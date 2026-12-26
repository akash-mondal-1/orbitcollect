import { NextResponse } from "next/server";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cfg = getServerConfig();
    const store = await getInitializedStore();
    const indexerState = await store.getIndexerState();

    const server = new SorobanRpc.Server(cfg.rpcUrl);
    const rpcHealth = await server.getHealth();

    return NextResponse.json({
      ok: true,
      network: cfg.network,
      storageDriver: store.driver,
      vaultContractId: cfg.vaultContractId,
      usdcSacId: cfg.usdcSacId,
      rpc: {
        status: rpcHealth.status,
        latestLedger: rpcHealth.latestLedger,
        oldestLedger: rpcHealth.oldestLedger,
      },
      indexerState,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
