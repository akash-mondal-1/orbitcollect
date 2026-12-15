import { NextRequest, NextResponse } from "next/server";
import { readVaultOnChainState } from "@orbitcollect/stellar-core";
import { getAuthSession } from "@/lib/auth";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const cfg = getServerConfig();
    const session = await getAuthSession(req);
    let vaultOwner: string | null = null;

    try {
      const state = await readVaultOnChainState({
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        vaultContractId: cfg.vaultContractId,
        tokenContractId: cfg.usdcSacId,
      });
      vaultOwner = state.owner;
    } catch {
      vaultOwner = null;
    }

    const hasApiKeyConfigured = Boolean(
      cfg.merchantApiKey && cfg.merchantApiKey !== "replace-with-merchant-api-key"
    );

    return NextResponse.json({
      authenticated: session.authenticated,
      merchantAddress: session.merchantAddress,
      authMode: session.authMode,
      vaultOwner,
      hasApiKeyConfigured,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
