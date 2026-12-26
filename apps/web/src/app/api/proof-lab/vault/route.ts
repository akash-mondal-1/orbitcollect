import { NextResponse } from "next/server";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { readVaultOnChainState } from "@orbitcollect/stellar-core";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

/**
 * DB-independent read-only endpoint powering the Protocol 30 Proof Lab.
 * Queries Stellar Testnet RPC directly with zero secrets or database dependency.
 */
export async function GET() {
  try {
    const cfg = getServerConfig();
    const server = new SorobanRpc.Server(cfg.rpcUrl);
    const [health, vaultState] = await Promise.all([
      server.getHealth(),
      readVaultOnChainState({
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        vaultContractId: cfg.vaultContractId,
        tokenContractId: cfg.usdcSacId,
      }),
    ]);

    return NextResponse.json({
      ok: true,
      network: cfg.network,
      rpcUrl: cfg.rpcUrl,
      usdcCode: cfg.usdcCode,
      usdcIssuer: cfg.usdcIssuer,
      usdcSacId: cfg.usdcSacId,
      rpc: {
        status: health.status,
        latestLedger: health.latestLedger,
        oldestLedger: health.oldestLedger,
        ledgerRetentionWindow: health.ledgerRetentionWindow,
      },
      vault: {
        contractId: vaultState.vaultContractId,
        owner: vaultState.owner,
        balanceStroops: vaultState.balanceStroops.toString(),
        latestLedger: vaultState.latestLedger,
      },
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Unable to reach Stellar Testnet RPC right now." },
      { status: 502 }
    );
  }
}
