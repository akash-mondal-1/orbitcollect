import { NextRequest, NextResponse } from "next/server";
import { syncVaultEventsOnce } from "@orbitcollect/db";
import { getAuthSession } from "@/lib/auth";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

const PUBLIC_SYNC_COOLDOWN_MS = 3000;

export async function POST(req: NextRequest) {
  try {
    const cfg = getServerConfig();
    const store = await getInitializedStore();
    const session = await getAuthSession(req);

    let startLedger: number | undefined;
    try {
      const body = (await req.json()) as { startLedger?: number };
      if (typeof body?.startLedger === "number" && body.startLedger > 0) {
        if (!session.authenticated) {
          return NextResponse.json(
            { error: "Merchant authentication required to specify custom startLedger" },
            { status: 401 }
          );
        }
        startLedger = body.startLedger;
      }
    } catch {
      // Empty JSON body is fine for standard sync
    }

    if (!session.authenticated) {
      const current = await store.getIndexerState();
      if (current.lastSyncedAt) {
        const elapsed = Date.now() - new Date(current.lastSyncedAt).getTime();
        if (elapsed >= 0 && elapsed < PUBLIC_SYNC_COOLDOWN_MS) {
          return NextResponse.json({
            report: {
              scannedFromLedger: current.lastLedger,
              latestLedger: current.lastLedger,
              oldestLedger: current.lastLedger,
              eventsFetched: 0,
              processedCount: 0,
              duplicateCount: 0,
              unmatchedCount: 0,
              nextCursor: current.lastCursor,
              throttledCooldown: true,
            },
            indexerState: current,
          });
        }
      }
    }

    const report = await syncVaultEventsOnce(store, {
      rpcUrl: cfg.rpcUrl,
      vaultContractId: cfg.vaultContractId,
      tokenContractId: cfg.usdcSacId,
      lookbackLedgers: Number(process.env.INDEXER_LOOKBACK_LEDGERS || "2000"),
      startLedger,
    });

    const indexerState = await store.getIndexerState();
    return NextResponse.json({ report, indexerState });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
