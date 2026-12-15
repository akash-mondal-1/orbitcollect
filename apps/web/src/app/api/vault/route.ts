import { NextResponse } from "next/server";
import { readVaultOnChainState } from "@orbitcollect/stellar-core";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cfg = getServerConfig();
    const store = await getInitializedStore();

    const [onChain, metrics, indexerState, withdrawals] = await Promise.all([
      readVaultOnChainState({
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        vaultContractId: cfg.vaultContractId,
        tokenContractId: cfg.usdcSacId,
      }),
      store.getDashboardMetrics(),
      store.getIndexerState(),
      store.listWithdrawals(25),
    ]);

    return NextResponse.json({
      network: cfg.network,
      networkPassphrase: cfg.networkPassphrase,
      storageDriver: store.driver,
      usdcCode: cfg.usdcCode,
      usdcIssuer: cfg.usdcIssuer,
      usdcSacId: cfg.usdcSacId,
      vault: {
        contractId: onChain.vaultContractId,
        owner: onChain.owner,
        balanceStroops: onChain.balanceStroops.toString(),
        latestLedger: onChain.latestLedger,
      },
      metrics,
      indexerState,
      withdrawals,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
