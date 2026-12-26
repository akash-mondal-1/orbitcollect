import os from "node:os";
import { performance } from "node:perf_hooks";
import {
  STELLAR_TESTNET_DEFAULTS,
  decodeMuxedContractAddress,
  encodeMuxedContractAddress,
  reconcileInvoicePayment,
} from "@orbitcollect/stellar-core";

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function runMuxedRoundTrip(count) {
  const contractId = STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;
  const start = performance.now();
  const seen = new Set();

  for (let i = 1; i <= count; i++) {
    const id = BigInt(100_000 + i);
    const wAddr = encodeMuxedContractAddress(contractId, id);
    seen.add(wAddr);
    const decoded = decodeMuxedContractAddress(wAddr);
    if (decoded.contractId !== contractId || decoded.muxedId !== id) {
      throw new Error(`Round-trip mismatch at id=${id}`);
    }
  }

  const elapsedMs = performance.now() - start;
  if (seen.size !== count) {
    throw new Error(`Expected ${count} unique W... addresses, got ${seen.size}`);
  }
  return { count, uniqueCount: seen.size, elapsedMs };
}

function runReconciliationBenchmark(count) {
  const start = performance.now();
  let finalStatus = "PENDING";
  let received = 0n;
  const expected = BigInt(count) * 1000n;

  for (let i = 0; i < count; i++) {
    const res = reconcileInvoicePayment({
      expectedAmountStroops: expected,
      previousReceivedStroops: received,
      incomingAmountStroops: 1000n,
      currentStatus: finalStatus,
    });
    received = res.newReceivedStroops;
    finalStatus = res.newStatus;
  }

  const elapsedMs = performance.now() - start;
  if (finalStatus !== "PAID") {
    throw new Error(`Expected final status PAID, got ${finalStatus}`);
  }
  return { count, elapsedMs, finalStatus };
}

function main() {
  const sampleRuns = 5;
  const addrCount = 1000;
  const recCount = 10000;

  const addrTimes = [];
  for (let r = 0; r < sampleRuns; r++) {
    addrTimes.push(runMuxedRoundTrip(addrCount).elapsedMs);
  }

  const recTimes = [];
  for (let r = 0; r < sampleRuns; r++) {
    recTimes.push(runReconciliationBenchmark(recCount).elapsedMs);
  }

  const medAddr = median(addrTimes);
  const medRec = median(recTimes);

  console.log("=== ORBITCOLLECT SYNTHETIC LOCAL BENCHMARK ===");
  console.log("Notice: Synthetic local CPU measurements only (excludes network/RPC latency).");
  console.log("Environment:", {
    node: process.version,
    platform: `${os.platform()}-${os.arch()}`,
    cpuCount: os.cpus().length,
    sampleRuns,
  });
  console.log(`Muxed W... encode+decode (${addrCount} unique IDs):`, {
    medianMs: Number(medAddr.toFixed(2)),
    minMs: Number(Math.min(...addrTimes).toFixed(2)),
    maxMs: Number(Math.max(...addrTimes).toFixed(2)),
    opsPerSec: Math.round((addrCount / medAddr) * 1000),
  });
  console.log(`Deterministic stroop reconciliation (${recCount} sequential installments):`, {
    medianMs: Number(medRec.toFixed(2)),
    minMs: Number(Math.min(...recTimes).toFixed(2)),
    maxMs: Number(Math.max(...recTimes).toFixed(2)),
    opsPerSec: Math.round((recCount / medRec) * 1000),
  });
}

main();
