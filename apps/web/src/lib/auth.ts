import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import {
  Account,
  Keypair,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  isValidStellarAccountAddress,
  readVaultOnChainState,
} from "@orbitcollect/stellar-core";
import { getInitializedStore } from "./db";
import { getServerConfig, getSessionSecret } from "./server-config";

export const SESSION_COOKIE_NAME = "orbitcollect_session";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const OWNER_CACHE_TTL_MS = 15 * 1000;

let cachedOwner: { owner: string; fetchedAt: number } | null = null;

async function getCurrentVaultOwner(): Promise<string> {
  if (cachedOwner && Date.now() - cachedOwner.fetchedAt < OWNER_CACHE_TTL_MS) {
    return cachedOwner.owner;
  }
  const cfg = getServerConfig();
  const state = await readVaultOnChainState({
    rpcUrl: cfg.rpcUrl,
    networkPassphrase: cfg.networkPassphrase,
    vaultContractId: cfg.vaultContractId,
    tokenContractId: cfg.usdcSacId,
  });
  cachedOwner = { owner: state.owner, fetchedAt: Date.now() };
  return state.owner;
}

interface SignedTokenPayload {
  kind: "challenge" | "session";
  address: string;
  nonce?: string;
  domain?: string;
  mode?: "wallet_session" | "api_key";
  exp: number;
}

function signPayload(payload: SignedTokenPayload): string {
  const secret = getSessionSecret();
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifySignedPayload(
  token: string,
  expectedKind: "challenge" | "session"
): SignedTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const secret = getSessionSecret();
  const expectedSig = crypto.createHmac("sha256", secret).update(data).digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(data, "base64url").toString("utf8")
    ) as SignedTokenPayload;
    if (parsed.kind !== expectedKind) return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isConfiguredApiKeyValid(candidate: string | null): boolean {
  const cfg = getServerConfig();
  if (
    !cfg.merchantApiKey ||
    cfg.merchantApiKey === "replace-with-merchant-api-key" ||
    !candidate
  ) {
    return false;
  }
  const a = Buffer.from(candidate);
  const b = Buffer.from(cfg.merchantApiKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function resolveRequestDomain(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    "localhost:3000"
  ).split(",")[0].trim();
}

export async function createWalletAuthChallenge(
  address: string,
  appDomain = "orbitcollect.local"
): Promise<{
  challengeXdr: string;
  challengeToken: string;
  vaultOwner: string;
}> {
  if (!isValidStellarAccountAddress(address)) {
    throw new Error("Invalid Stellar public address (G...)");
  }
  const cfg = getServerConfig();
  const vaultOwner = await getCurrentVaultOwner();

  if (address !== vaultOwner) {
    throw new Error(
      `Address ${address} is not the on-chain vault owner (${vaultOwner})`
    );
  }

  const nonce = crypto.randomBytes(16).toString("hex");
  const nowSec = Math.floor(Date.now() / 1000);
  const account = new Account(address, "0");

  // Domain value must fit Stellar ManageData 64-byte limit
  const safeDomain = appDomain.slice(0, 64);

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: cfg.networkPassphrase,
    timebounds: { minTime: nowSec - 60, maxTime: nowSec + 300 },
  })
    .addOperation(
      Operation.manageData({
        name: "orbitcollect_auth",
        value: nonce,
      })
    )
    .addOperation(
      Operation.manageData({
        name: "orbitcollect_domain",
        value: safeDomain,
      })
    )
    .build();

  const challengeToken = signPayload({
    kind: "challenge",
    address,
    nonce,
    domain: safeDomain,
    exp: Date.now() + CHALLENGE_TTL_MS,
  });

  return {
    challengeXdr: tx.toXDR(),
    challengeToken,
    vaultOwner,
  };
}

export async function verifyWalletAuthChallenge(params: {
  signedTxXdr: string;
  challengeToken: string;
  expectedDomain?: string;
}): Promise<{ sessionToken: string; address: string }> {
  const payload = verifySignedPayload(params.challengeToken, "challenge");
  if (!payload || !payload.nonce || !payload.domain) {
    throw new Error("Auth challenge expired or invalid");
  }

  if (params.expectedDomain && payload.domain !== params.expectedDomain.slice(0, 64)) {
    throw new Error("Auth challenge domain mismatch");
  }

  const cfg = getServerConfig();
  const parsedTx = TransactionBuilder.fromXDR(
    params.signedTxXdr,
    cfg.networkPassphrase
  ) as Transaction;

  if (parsedTx.source !== payload.address) {
    throw new Error("Transaction source does not match challenge address");
  }
  if (parsedTx.sequence !== "0") {
    throw new Error("Auth challenge transaction must use sequence 0");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !parsedTx.timeBounds ||
    nowSec < Number(parsedTx.timeBounds.minTime) ||
    nowSec > Number(parsedTx.timeBounds.maxTime)
  ) {
    throw new Error("Auth challenge transaction timebounds expired");
  }

  if (parsedTx.operations.length !== 2) {
    throw new Error("Unexpected operations in auth challenge");
  }

  const authOp = parsedTx.operations[0];
  const domainOp = parsedTx.operations[1];
  if (
    authOp?.type !== "manageData" ||
    authOp.name !== "orbitcollect_auth" ||
    !authOp.value ||
    Buffer.from(authOp.value).toString("utf8") !== payload.nonce ||
    domainOp?.type !== "manageData" ||
    domainOp.name !== "orbitcollect_domain" ||
    !domainOp.value ||
    Buffer.from(domainOp.value).toString("utf8") !== payload.domain
  ) {
    throw new Error("Challenge nonce or domain mismatch");
  }

  const kp = Keypair.fromPublicKey(payload.address);
  const txHash = parsedTx.hash();
  const hasValidSignature = parsedTx.signatures.some((decSig) => {
    try {
      return kp.verify(txHash, decSig.signature);
    } catch {
      return false;
    }
  });

  if (!hasValidSignature) {
    throw new Error("Invalid Ed25519 signature on auth challenge");
  }

  const vaultOwner = await getCurrentVaultOwner();
  if (payload.address !== vaultOwner) {
    throw new Error("Signer is no longer the on-chain vault owner");
  }

  const store = await getInitializedStore();
  const consumed = await store.consumeAuthNonce(
    payload.nonce,
    new Date(payload.exp).toISOString()
  );
  if (!consumed) {
    throw new Error("Auth challenge already used (replay rejected)");
  }

  const sessionToken = signPayload({
    kind: "session",
    address: payload.address,
    mode: "wallet_session",
    exp: Date.now() + SESSION_TTL_MS,
  });

  return { sessionToken, address: payload.address };
}

export function createApiKeySessionToken(ownerAddress: string): string {
  return signPayload({
    kind: "session",
    address: ownerAddress,
    mode: "api_key",
    exp: Date.now() + SESSION_TTL_MS,
  });
}

export async function getAuthSession(req?: NextRequest): Promise<{
  authenticated: boolean;
  merchantAddress: string | null;
  authMode: "wallet_session" | "api_key" | "none";
}> {
  if (req) {
    const headerKey =
      req.headers.get("x-api-key") ||
      req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
      null;
    if (isConfiguredApiKeyValid(headerKey)) {
      return {
        authenticated: true,
        merchantAddress: "API_KEY_OPERATOR",
        authMode: "api_key",
      };
    }
  }

  const cookieStore = await cookies();
  const rawToken =
    req?.cookies.get(SESSION_COOKIE_NAME)?.value ||
    cookieStore.get(SESSION_COOKIE_NAME)?.value;

  if (!rawToken) {
    return { authenticated: false, merchantAddress: null, authMode: "none" };
  }

  const verified = verifySignedPayload(rawToken, "session");
  if (!verified) {
    return { authenticated: false, merchantAddress: null, authMode: "none" };
  }

  return {
    authenticated: true,
    merchantAddress: verified.address,
    authMode: verified.mode ?? "wallet_session",
  };
}

function isSameOriginCsrfValid(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = resolveRequestDomain(req);
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function requireMerchantAuth(req: NextRequest): Promise<
  | { ok: true; merchantAddress: string; authMode: "wallet_session" | "api_key" }
  | { ok: false; status: number; error: string }
> {
  const session = await getAuthSession(req);
  if (!session.authenticated || !session.merchantAddress || session.authMode === "none") {
    return {
      ok: false,
      status: 401,
      error:
        "Merchant authentication required. Connect & sign with the vault owner wallet or authenticate with MERCHANT_API_KEY.",
    };
  }

  if (session.authMode === "wallet_session") {
    if (!isSameOriginCsrfValid(req)) {
      return { ok: false, status: 403, error: "Cross-origin request rejected" };
    }
    try {
      const currentOwner = await getCurrentVaultOwner();
      if (session.merchantAddress !== currentOwner) {
        return {
          ok: false,
          status: 403,
          error: "Wallet session is no longer the on-chain vault owner",
        };
      }
    } catch {
      return {
        ok: false,
        status: 503,
        error: "Unable to verify current on-chain vault owner via Stellar RPC",
      };
    }
  }

  return {
    ok: true,
    merchantAddress: session.merchantAddress,
    authMode: session.authMode,
  };
}
