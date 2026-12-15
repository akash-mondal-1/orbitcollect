import { NextRequest, NextResponse } from "next/server";
import { readVaultOnChainState } from "@orbitcollect/stellar-core";
import {
  createApiKeySessionToken,
  isConfiguredApiKeyValid,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { getServerConfig } from "@/lib/server-config";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { apiKey?: string };
    if (!isConfiguredApiKeyValid(body.apiKey?.trim() || null)) {
      return NextResponse.json(
        { error: "Invalid or unconfigured MERCHANT_API_KEY" },
        { status: 401 }
      );
    }

    const cfg = getServerConfig();
    let ownerAddress = "API_KEY_OPERATOR";
    try {
      const state = await readVaultOnChainState({
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.networkPassphrase,
        vaultContractId: cfg.vaultContractId,
        tokenContractId: cfg.usdcSacId,
      });
      ownerAddress = state.owner;
    } catch {
      // Keep fallback label if RPC is temporarily unreachable
    }

    const sessionToken = createApiKeySessionToken(ownerAddress);
    const res = NextResponse.json({
      authenticated: true,
      address: ownerAddress,
      authMode: "api_key",
    });
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
