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
 * Uses both in-process deduplication and a database lease lock so concurrent
 * serverless invocations or workers never race on checkpoints.
 */
export async function syncVaultEventsOnce(
  store: OrbitStore,
  config: SyncConfig = getEnvSyncConfig()
): Promise<SyncReport> {
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    const acquired = await store.acquireIndexerLock(30_000);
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

      await store.updateIndexerState({
        lastLedger: Math.max(maxEventLedger, res.latestLedger),
        lastCursor: res.nextCursor,
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });

      return {
        scannedFromLedger: startLedger ?? null,
        latestLedger: res.latestLedger,
        oldestLedger: res.oldestLedger,
        eventsFetched: res.events.length,
        processedCount,
        duplicateCount,
        unmatchedCount,
        nextCursor: res.nextCursor,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await store.updateIndexerState({
        lastError: message,
      });
      throw err;
    } finally {
      await store.releaseIndexerLock().catch(() => {});
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}
