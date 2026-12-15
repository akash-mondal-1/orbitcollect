import fs from "node:fs";
import path from "node:path";
import { getEnvSyncConfig, getStore, syncVaultEventsOnce } from "@orbitcollect/db";

function loadRootEnv(): void {
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "..", "..", ".env"),
  ];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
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
  if (!process.env.SQLITE_DB_PATH && !process.env.DATABASE_URL) {
    process.env.SQLITE_DB_PATH = path.resolve(
      process.cwd(),
      "..",
      "..",
      "data",
      "orbitcollect.db"
    );
  } else if (process.env.SQLITE_DB_PATH?.startsWith("./")) {
    // Resolve relative SQLITE_DB_PATH from repo root when run via npm workspace
    const repoRootCandidate = path.resolve(process.cwd(), "..", "..", process.env.SQLITE_DB_PATH);
    if (fs.existsSync(path.dirname(repoRootCandidate))) {
      process.env.SQLITE_DB_PATH = repoRootCandidate;
    }
  }
}

loadRootEnv();

const pollIntervalMs = Math.max(
  2000,
  Number(process.env.INDEXER_POLL_INTERVAL_MS || "6000")
);
const runOnce = process.argv.includes("--once");

async function main() {
  const store = await getStore();
  const config = getEnvSyncConfig();

  console.log("[orbitcollect-indexer] Starting Stellar Testnet SAC payment indexer");
  console.log(`[orbitcollect-indexer] Storage driver: ${store.driver}`);
  console.log(`[orbitcollect-indexer] RPC URL:        ${config.rpcUrl}`);
  console.log(`[orbitcollect-indexer] Vault contract: ${config.vaultContractId}`);
  console.log(`[orbitcollect-indexer] USDC SAC:       ${config.tokenContractId}`);

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    console.log("[orbitcollect-indexer] Shutting down gracefully...");
    await store.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  do {
    try {
      const report = await syncVaultEventsOnce(store, config);
      if (report.eventsFetched > 0 || runOnce) {
        console.log(
          `[orbitcollect-indexer] Synced ledger ${report.latestLedger}: fetched=${report.eventsFetched}, processed=${report.processedCount}, duplicate=${report.duplicateCount}, unmatched=${report.unmatchedCount}`
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[orbitcollect-indexer] Sync error: ${message}`);
    }

    if (runOnce || stopping) break;
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  } while (!stopping);

  await store.close();
}

main().catch((err) => {
  console.error("[orbitcollect-indexer] Fatal error:", err);
  process.exit(1);
});
