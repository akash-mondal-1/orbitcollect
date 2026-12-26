import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function loadEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}

async function api(baseUrl, pathStr, init = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${baseUrl}${pathStr}`, {
        ...init,
        headers: { Connection: "close", ...(init.headers || {}) },
      });
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${pathStr}: ${JSON.stringify(json)}`);
      }
      return json;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

async function main() {
  loadEnv();
  const baseUrl = process.env.ORBITCOLLECT_BASE_URL || "http://localhost:3000";
  const apiKey = process.env.MERCHANT_API_KEY;
  if (!apiKey || apiKey === "replace-with-merchant-api-key") {
    throw new Error("Set MERCHANT_API_KEY in .env before running demo:e2e");
  }

  const headers = {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
  };

  console.log(`Running ORBITCOLLECT E2E Testnet verification against ${baseUrl}`);
  const health = await api(baseUrl, "/api/health");
  console.log("Health check OK:", {
    network: health.network,
    storageDriver: health.storageDriver,
    vaultContractId: health.vaultContractId,
    latestLedger: health.rpc.latestLedger,
  });

  const ts = Date.now().toString().slice(-6);
  const inv1Res = await api(baseUrl, "/api/invoices", {
    method: "POST",
    headers,
    body: JSON.stringify({
      referenceCode: `INV-E2E-${ts}-A`,
      customerLabel: "Northstar Marketplace",
      amountUsdc: "1.10",
      description: "E2E exact settlement test",
    }),
  });
  const inv1 = inv1Res.invoice;

  const inv2Res = await api(baseUrl, "/api/invoices", {
    method: "POST",
    headers,
    body: JSON.stringify({
      referenceCode: `INV-E2E-${ts}-B`,
      customerLabel: "Solstice Logistics",
      amountUsdc: "2.00",
      description: "E2E partial + completion test",
    }),
  });
  const inv2 = inv2Res.invoice;

  console.log(`Created Invoice 1 (${inv1.referenceCode}): ${inv1.muxedAddress} (muxedId=${inv1.muxedId})`);
  console.log(`Created Invoice 2 (${inv2.referenceCode}): ${inv2.muxedAddress} (muxedId=${inv2.muxedId})`);

  console.log("\nPaying Invoice 1 (1.10 USDC exact)...");
  execFileSync("node", ["scripts/pay-testnet.mjs", inv1.muxedAddress, "1.10"], {
    stdio: "inherit",
  });

  console.log("\nPaying Invoice 2 partial installment (0.75 USDC of 2.00 USDC)...");
  execFileSync("node", ["scripts/pay-testnet.mjs", inv2.muxedAddress, "0.75"], {
    stdio: "inherit",
  });

  const sync1 = await api(baseUrl, "/api/indexer/sync", { method: "POST", headers });
  console.log("\nSync 1 report:", sync1.report);

  const check1 = await api(baseUrl, `/api/invoices/${inv1.id}`);
  const check2Partial = await api(baseUrl, `/api/invoices/${inv2.id}`);
  console.log(`Invoice 1 status after sync 1: ${check1.invoice.status} (${check1.invoice.receivedAmountStroops} stroops)`);
  console.log(`Invoice 2 status after sync 1: ${check2Partial.invoice.status} (${check2Partial.invoice.receivedAmountStroops} stroops)`);

  if (check1.invoice.status !== "PAID") {
    throw new Error(`Expected Invoice 1 PAID, got ${check1.invoice.status}`);
  }
  if (check2Partial.invoice.status !== "PARTIAL") {
    throw new Error(`Expected Invoice 2 PARTIAL, got ${check2Partial.invoice.status}`);
  }

  console.log("\nPaying Invoice 2 remaining balance (1.25 USDC)...");
  execFileSync("node", ["scripts/pay-testnet.mjs", inv2.muxedAddress, "1.25"], {
    stdio: "inherit",
  });

  const sync2 = await api(baseUrl, "/api/indexer/sync", { method: "POST", headers });
  console.log("\nSync 2 report:", sync2.report);

  // Re-run sync to verify idempotency (duplicateCount >= 0, processedCount === 0)
  const syncIdempotent = await api(baseUrl, "/api/indexer/sync", { method: "POST", headers });
  console.log("Idempotency re-sync report:", syncIdempotent.report);
  if (syncIdempotent.report.processedCount !== 0) {
    throw new Error("Expected 0 newly processed events on idempotent re-sync!");
  }

  const check2Final = await api(baseUrl, `/api/invoices/${inv2.id}`);
  console.log(`Invoice 2 final status: ${check2Final.invoice.status} (${check2Final.invoice.receivedAmountStroops} stroops)`);
  if (check2Final.invoice.status !== "PAID") {
    throw new Error(`Expected Invoice 2 PAID, got ${check2Final.invoice.status}`);
  }

  console.log("\nE2E TESTNET VERIFICATION PASSED!");
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
