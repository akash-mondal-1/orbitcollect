import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Networks } from "@stellar/stellar-sdk";
import { STELLAR_TESTNET_DEFAULTS } from "@orbitcollect/stellar-core";

let envLoaded = false;

/**
 * Loads root-level `.env` when running inside Next.js monorepo (`apps/web`),
 * without overriding already-set process environment variables.
 */
export function ensureRootEnvLoaded(): void {
  if (envLoaded) return;
  envLoaded = true;
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "..", "..", ".env"),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

let ephemeralDevSecret: string | null = null;

export function getSessionSecret(): string {
  ensureRootEnvLoaded();
  const configured = process.env.AUTH_SESSION_SECRET?.trim();
  if (configured && configured !== "replace-with-32-byte-random-hex-for-production") {
    return configured;
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString("hex");
    if (process.env.NODE_ENV === "production") {
      console.warn(
        "[orbitcollect-auth] AUTH_SESSION_SECRET is not configured; using ephemeral process secret."
      );
    }
  }
  return ephemeralDevSecret;
}

export function getServerConfig() {
  ensureRootEnvLoaded();
  const network = (process.env.STELLAR_NETWORK || STELLAR_TESTNET_DEFAULTS.network).toUpperCase();
  const networkPassphrase =
    network === "MAINNET" || network === "PUBLIC"
      ? Networks.PUBLIC
      : STELLAR_TESTNET_DEFAULTS.networkPassphrase;

  return {
    network,
    networkPassphrase,
    rpcUrl: process.env.STELLAR_RPC_URL || STELLAR_TESTNET_DEFAULTS.rpcUrl,
    horizonUrl: process.env.STELLAR_HORIZON_URL || STELLAR_TESTNET_DEFAULTS.horizonUrl,
    vaultContractId:
      process.env.VAULT_CONTRACT_ID || STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
    usdcCode: process.env.USDC_ASSET_CODE || STELLAR_TESTNET_DEFAULTS.usdcCode,
    usdcIssuer: process.env.USDC_ASSET_ISSUER || STELLAR_TESTNET_DEFAULTS.usdcIssuer,
    usdcSacId: process.env.USDC_SAC_CONTRACT_ID || STELLAR_TESTNET_DEFAULTS.usdcSacId,
    merchantApiKey: process.env.MERCHANT_API_KEY?.trim() || null,
  };
}
