import crypto from "node:crypto";
import {
  fetchVaultTransferEvents,
  STELLAR_TESTNET_DEFAULTS,
} from "@orbitcollect/stellar-core";
import type { OrbitStore } from "./store.js";

export interface SyncConfig {
  rpcUrl: string;
  vaultContractId: string;
  tokenContractId: string;
  lookbackLedgers?: number;
  startLedger?: number;
}

export interface SyncReport {
  scannedFromLedger: number | null;
  latestLedger: number;
  oldestLedger: number;
  eventsFetched: number;
  processedCount: number;
  duplicateCount: number;
  unmatchedCount: number;
  nextCursor: string | null;
  skippedDueToLock?: boolean;
  gapDetected?: boolean;
  gapStartLedger?: number;
  gapEndLedger?: number;
  warning?: string;
}

export function getEnvSyncConfig(): SyncConfig {
  return {
    rpcUrl: process.env.STELLAR_RPC_URL || STELLAR_TESTNET_DEFAULTS.rpcUrl,
    vaultContractId:
      process.env.VAULT_CONTRACT_ID || STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
    tokenContractId:
      process.env.USDC_SAC_CONTRACT_ID || STELLAR_TESTNET_DEFAULTS.usdcSacId,
    lookbackLedgers: Number(process.env.INDEXER_LOOKBACK_LEDGERS || "2000"),
  };
}

let inFlightSync: Promise<SyncReport> | null = null;

/**
 * Synchronizes incoming SAC transfer events targeting the configured vault contract.
 * Uses in-process deduplication, a DB lease lock with a unique fencing owner token,
 * and explicit warnings when Soroban RPC retention has pruned past the stored checkpoint.
 */
export async function syncVaultEventsOnce(
  store: OrbitStore,
  config: SyncConfig = getEnvSyncConfig()
): Promise<SyncReport> {
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    const lockOwner = crypto.randomUUID();
    const acquired = await store.acquireIndexerLock(30_000, lockOwner);
    const state = await store.getIndexerState();
    if (!acquired) {
      return {
        scannedFromLedger: state.lastLedger || null,
        latestLedger: state.lastLedger,
        oldestLedger: state.lastLedger,
        eventsFetched: 0,
        processedCount: 0,
        duplicateCount: 0,
        unmatchedCount: 0,
        nextCursor: state.lastCursor,
        skippedDueToLock: true,
      };
    }

    try {
      const startLedger =
        config.startLedger !== undefined
          ? config.startLedger
          : state.lastLedger > 0
            ? state.lastLedger
            : undefined;

      const res = await fetchVaultTransferEvents({
        rpcUrl: config.rpcUrl,
        vaultContractId: config.vaultContractId,
        tokenContractId: config.tokenContractId,
        cursor: config.startLedger !== undefined ? null : state.lastCursor,
        startLedger,
        lookbackLedgers: config.lookbackLedgers,
      });

      const gapDetected =
        state.lastLedger > 0 && state.lastLedger < res.oldestLedger;
      const gapStartLedger = gapDetected ? state.lastLedger + 1 : undefined;
      const gapEndLedger = gapDetected ? res.oldestLedger - 1 : undefined;
      const warning = gapDetected
        ? `Retention gap detected: ledgers ${gapStartLedger}..${gapEndLedger} are older than Soroban RPC oldestLedger (${res.oldestLedger}). Backfill requires an archive RPC provider.`
        : undefined;

      let processedCount = 0;
      let duplicateCount = 0;
      let unmatchedCount = 0;

      for (const ev of res.events) {
        const result = await store.ingestTransferEvent(ev);
        if (result.outcome === "PROCESSED") processedCount++;
        else if (result.outcome === "DUPLICATE") duplicateCount++;
        else if (result.outcome === "UNMATCHED") unmatchedCount++;
      }

      const maxEventLedger = res.events.reduce(
        (max, ev) => Math.max(max, ev.ledger),
        state.lastLedger
      );

      await store.updateIndexerState(
        {
          lastLedger: Math.max(maxEventLedger, res.latestLedger),
          lastCursor: res.nextCursor,
          lastSyncedAt: new Date().toISOString(),
          lastError: warning ?? null,
        },
        lockOwner
      );

      return {
        scannedFromLedger: startLedger ?? null,
        latestLedger: res.latestLedger,
        oldestLedger: res.oldestLedger,
        eventsFetched: res.events.length,
        processedCount,
        duplicateCount,
        unmatchedCount,
        nextCursor: res.nextCursor,
        gapDetected,
        gapStartLedger,
        gapEndLedger,
        warning,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await store
        .updateIndexerState({ lastError: message }, lockOwner)
        .catch(() => {});
      throw err;
    } finally {
      await store.releaseIndexerLock(lockOwner).catch(() => {});
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}
