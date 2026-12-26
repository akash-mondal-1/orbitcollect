"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Layers,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  STELLAR_TESTNET_DEFAULTS,
  decodeMuxedContractAddress,
  encodeMuxedContractAddress,
} from "@orbitcollect/stellar-core";
import {
  formatStroops,
  stellarExpertTxUrl,
  stellarLabContractUrl,
  truncateAddress,
} from "@/lib/format";
import { CopyButton } from "./CopyButton";

interface LiveVaultResponse {
  ok: boolean;
  network: string;
  usdcCode: string;
  usdcIssuer: string;
  usdcSacId: string;
  rpc: {
    status: string;
    latestLedger: number;
    oldestLedger: number;
    ledgerRetentionWindow: number;
  };
  vault: {
    contractId: string;
    owner: string;
    balanceStroops: string;
    latestLedger: number;
  };
}

interface VerifiedExample {
  id: string;
  label: string;
  purpose: string;
  amount: string;
  muxedId: string | null;
  wAddress: string | null;
  ledger: number;
  txHash: string;
  expectedStatus: string;
  recordedAt: string;
}

const VERIFIED_EXAMPLES: VerifiedExample[] = [
  {
    id: "prod-a",
    label: "Prod Invoice A (Exact)",
    purpose: "Live Vercel + Supabase E2E exact payment reconciled to PAID",
    amount: "1.00 USDC",
    muxedId: "354904150088",
    wAddress: "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAABJKD34QJCMDI",
    ledger: 6457219,
    txHash: "ea211b51a562e5783cb603750321d0ad53501b6ddc371bbcc2a45752d3f56557",
    expectedStatus: "PAID (10000000 / 10000000 stroops)",
    recordedAt: "2026-12-26",
  },
  {
    id: "prod-b1",
    label: "Prod Invoice B (Installment 1)",
    purpose: "Live underpayment detected and reconciled to PARTIAL",
    amount: "0.75 USDC",
    muxedId: "687912645414",
    wAddress: "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAACQCVSPTEYOWW",
    ledger: 6457222,
    txHash: "5c7697ad9ff2af314fb391d95b9a8f6b1459aa9d620d7ab38a573e614ce49508",
    expectedStatus: "PARTIAL (7500000 / 20000000 stroops)",
    recordedAt: "2026-12-26",
  },
  {
    id: "prod-c",
    label: "Prod Invoice C (Overpayment)",
    purpose: "Live overpayment detected and reconciled to OVERPAID",
    amount: "1.10 USDC",
    muxedId: "727002905377",
    wAddress: "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAACUUJP73EEH2W",
    ledger: 6457226,
    txHash: "b8ffbd06a1f0d94e27685dd3ad571c6b38eef62394bcfcdc564ce6d3e4b0ec91",
    expectedStatus: "OVERPAID (11000000 / 10000000 stroops)",
    recordedAt: "2026-12-26",
  },
  {
    id: "prod-b2",
    label: "Prod Invoice B (Installment 2)",
    purpose: "Live completion installment reconciled cumulatively to PAID",
    amount: "1.25 USDC",
    muxedId: "687912645414",
    wAddress: "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAACQCVSPTEYOWW",
    ledger: 6457233,
    txHash: "5286d2f78abc146771af9db0b73b23c46ba2a938813271c40a55f66e8203bc27",
    expectedStatus: "PAID (20000000 / 20000000 stroops)",
    recordedAt: "2026-12-26",
  },
  {
    id: "prod-wd",
    label: "Prod Owner Withdrawal",
    purpose: "Owner-authorized OrbitCollectVault.withdraw() verified on-chain",
    amount: "0.50 USDC",
    muxedId: null,
    wAddress: null,
    ledger: 6457237,
    txHash: "1d7800a60aa743f924a302c5f9d107d147b5a010065e9938a874384e7fa8716a",
    expectedStatus: "CONFIRMED (5000000 stroops)",
    recordedAt: "2026-12-26",
  },
  {
    id: "spike-1",
    label: "Historical Spike #1 (Horizon)",
    purpose: "Initial Protocol 30 spike transfer (past 7d Soroban RPC window)",
    amount: "1.25 USDC",
    muxedId: "100001",
    wAddress: "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUEEYO",
    ledger: 6265282,
    txHash: "e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886",
    expectedStatus: "VERIFIED (to_muxed_id=100001)",
    recordedAt: "2026-12-15",
  },
  {
    id: "withdraw-1",
    label: "Historical Withdrawal (Horizon)",
    purpose: "Initial owner withdrawal (past 7d Soroban RPC window)",
    amount: "1.00 USDC",
    muxedId: null,
    wAddress: null,
    ledger: 6265304,
    txHash: "73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9",
    expectedStatus: "CONFIRMED (owner.require_auth())",
    recordedAt: "2026-12-15",
  },
];

export function ProofLabClient() {
  const [live, setLive] = useState<LiveVaultResponse | null>(null);
  const [loadingLive, setLoadingLive] = useState(true);
  const [liveError, setLiveError] = useState<string | null>(null);

  const [encodeContract, setEncodeContract] = useState<string>(
    STELLAR_TESTNET_DEFAULTS.defaultVaultContractId
  );
  const [encodeMuxedId, setEncodeMuxedId] = useState("354904150088");
  const [decodeInput, setDecodeInput] = useState(
    "WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAABJKD34QJCMDI"
  );

  const [horizonChecks, setHorizonChecks] = useState<
    Record<string, { state: "checking" | "verified" | "error"; detail: string }>
  >({});

  const loadLiveVault = useCallback(async () => {
    setLoadingLive(true);
    setLiveError(null);
    try {
      const res = await fetch("/api/proof-lab/vault", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Unable to fetch live vault state");
      }
      setLive(data as LiveVaultResponse);
      setEncodeContract(data.vault.contractId);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : "RPC fetch failed");
    } finally {
      setLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    loadLiveVault();
  }, [loadLiveVault]);

  let encodedAddress: string | null = null;
  let encodeError: string | null = null;
  try {
    encodedAddress = encodeMuxedContractAddress(encodeContract.trim(), encodeMuxedId.trim());
  } catch (err) {
    encodeError = err instanceof Error ? err.message : "Invalid inputs";
  }

  let decodedResult: { contractId: string; muxedId: string } | null = null;
  let decodeError: string | null = null;
  try {
    const d = decodeMuxedContractAddress(decodeInput.trim());
    decodedResult = { contractId: d.contractId, muxedId: d.muxedId.toString() };
  } catch (err) {
    decodeError = err instanceof Error ? err.message : "Invalid W... address";
  }

  const verifyOnHorizon = async (item: VerifiedExample) => {
    setHorizonChecks((prev) => ({
      ...prev,
      [item.id]: { state: "checking", detail: "Querying Horizon + Soroban RPC..." },
    }));
    try {
      const [hzRes, rpcRes] = await Promise.all([
        fetch(`${STELLAR_TESTNET_DEFAULTS.horizonUrl}/transactions/${item.txHash}`),
        fetch(STELLAR_TESTNET_DEFAULTS.rpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTransaction",
            params: { hash: item.txHash },
          }),
        }).catch(() => null),
      ]);
      if (!hzRes.ok) {
        throw new Error(`Horizon returned HTTP ${hzRes.status}`);
      }
      const data = (await hzRes.json()) as { successful: boolean; ledger: number };
      let rpcStatus = "UNAVAILABLE";
      if (rpcRes && rpcRes.ok) {
        const rpcJson = (await rpcRes.json()) as { result?: { status?: string } };
        rpcStatus = rpcJson.result?.status || "NOT_FOUND";
      }
      const rpcLabel =
        rpcStatus === "SUCCESS"
          ? "RPC: SUCCESS"
          : rpcStatus === "NOT_FOUND"
            ? "RPC: pruned (>7d)"
            : `RPC: ${rpcStatus}`;
      setHorizonChecks((prev) => ({
        ...prev,
        [item.id]: {
          state: data.successful ? "verified" : "error",
          detail: data.successful
            ? `Horizon: OK (#${data.ledger}) · ${rpcLabel}`
            : `Horizon: FAILED (#${data.ledger}) · ${rpcLabel}`,
        },
      }));
    } catch (err) {
      setHorizonChecks((prev) => ({
        ...prev,
        [item.id]: {
          state: "error",
          detail: err instanceof Error ? err.message : "Verification failed",
        },
      }));
    }
  };

  const baseVault = live?.vault.contractId || STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;
  const matchesVault = decodedResult?.contractId === baseVault;

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="ORBITCOLLECT" className="h-9 w-9 rounded-lg" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight text-white">
                  Protocol 30 Proof Lab
                </span>
                <span className="rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-cyan-300">
                  Read-Only · Live Testnet RPC
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Inspect real muxed contract address encoding, vault state, and verified Testnet evidence
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={loadLiveVault}
              disabled={loadingLive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingLive ? "animate-spin text-cyan-400" : ""}`} />
              Refresh RPC
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Dashboard
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Visual Pipeline */}
        <section className="rounded-2xl border border-slate-800/80 bg-[#0c1220] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
            <Layers className="h-4 w-4" />
            End-to-End Protocol 30 Attribution Flow
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-6">
            {[
              ["W... Address", "Base C... + uint64 muxed ID"],
              ["SAC transfer", "Customer sends Testnet USDC"],
              ["Base Vault C...", "Single pooled custody balance"],
              ["to_muxed_id", "Emitted in SAC transfer event"],
              ["Indexer Verify", "Checks token, vault, tx & idempotency"],
              ["Reconciled", "PENDING → PARTIAL → PAID / OVERPAID"],
            ].map(([title, sub], idx) => (
              <div
                key={title}
                className="relative rounded-xl border border-slate-800 bg-slate-950/70 p-3"
              >
                <div className="text-xs font-semibold text-white">{title}</div>
                <div className="mt-1 text-[11px] leading-snug text-slate-400">{sub}</div>
                {idx < 5 && (
                  <ArrowRight className="absolute -right-2.5 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-cyan-500/60 md:block" />
                )}
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            Educational verification tool powered by <code className="text-slate-400">@orbitcollect/stellar-core</code> (not an official Stellar explorer). Protocol 30 SAC transfers do not trigger callbacks inside the recipient vault contract; reconciliation runs off-chain from verified events.
          </p>
        </section>

        {/* Live On-Chain Vault State (DB-Independent) */}
        <section className="rounded-2xl border border-slate-800/80 bg-[#0c1220] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Live On-Chain Vault State (Direct Soroban RPC)
            </div>
            <span className="text-[11px] text-slate-400">
              No database credentials required
            </span>
          </div>

          {liveError ? (
            <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {liveError}
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  Base Vault Contract
                </p>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <code className="font-mono text-xs text-cyan-300">
                    {truncateAddress(baseVault, 7, 7)}
                  </code>
                  <CopyButton value={baseVault} />
                </div>
                <a
                  href={stellarLabContractUrl(baseVault)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:underline"
                >
                  Stellar Lab <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  Live USDC Balance
                </p>
                <p className="mt-1.5 font-mono text-lg font-semibold text-white tabular-nums">
                  {live ? `${formatStroops(live.vault.balanceStroops)} USDC` : "Loading..."}
                </p>
                <p className="text-[11px] text-slate-500">
                  {live ? `${live.vault.balanceStroops} stroops` : ""}
                </p>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  On-Chain Owner
                </p>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <code className="font-mono text-xs text-slate-200">
                    {live ? truncateAddress(live.vault.owner, 6, 6) : "—"}
                  </code>
                  {live && <CopyButton value={live.vault.owner} />}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Enforced by require_auth()</p>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-500">
                  RPC Event Retention
                </p>
                <p className="mt-1.5 font-mono text-xs text-emerald-300 tabular-nums">
                  {live
                    ? `#${live.rpc.oldestLedger.toLocaleString("en-US")} – #${live.rpc.latestLedger.toLocaleString("en-US")}`
                    : "—"}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {live
                    ? `${live.rpc.ledgerRetentionWindow.toLocaleString("en-US")} ledgers (~7 days)`
                    : ""}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Interactive W... Encoder & Decoder */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-800/80 bg-[#0c1220] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FlaskConical className="h-4 w-4 text-cyan-400" />
              Encode Base Contract + uint64 → W... Address
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Base Contract ID (C...)
                </label>
                <input
                  type="text"
                  value={encodeContract}
                  onChange={(e) => setEncodeContract(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Invoice Muxed ID (uint64)
                </label>
                <div className="mt-1 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={encodeMuxedId}
                    onChange={(e) => setEncodeMuxedId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                  {["354904150088", "687912645414", "727002905377", "100001"].map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setEncodeMuxedId(id)}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-500/40 hover:text-white"
                    >
                      {id}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                {encodeError ? (
                  <p className="text-xs text-rose-300">{encodeError}</p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Derived Protocol 30 Muxed Address</span>
                      {encodedAddress && (
                        <div className="flex items-center gap-2">
                          <CopyButton value={encodedAddress} label="Copy" />
                          <button
                            type="button"
                            onClick={() => setDecodeInput(encodedAddress!)}
                            className="text-cyan-400 hover:underline"
                          >
                            Send to Decoder →
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="break-all font-mono text-xs text-cyan-300">
                      {encodedAddress}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-[#0c1220] p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Decode &amp; Verify Any W... Address
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Muxed Contract Address (W...)
                </label>
                <textarea
                  rows={2}
                  value={decodeInput}
                  onChange={(e) => setDecodeInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                {decodeError ? (
                  <p className="text-xs text-rose-300">{decodeError}</p>
                ) : decodedResult ? (
                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-400">Decoded Base Contract:</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          matchesVault
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {matchesVault ? "Matches Live Vault" : "Different Contract"}
                      </span>
                    </div>
                    <p className="break-all font-mono text-slate-200">
                      {decodedResult.contractId}
                    </p>
                    <div className="pt-1">
                      <span className="text-slate-400">Extracted uint64 Muxed ID: </span>
                      <code className="font-mono font-semibold text-cyan-300">
                        {decodedResult.muxedId}
                      </code>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        {/* Verified Historical Evidence Table with Live Horizon Check */}
        <section className="overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0c1220]">
          <div className="border-b border-slate-800 px-5 py-4">
            <h2 className="text-sm font-semibold text-white">
              Verified Testnet Evidence Matrix (Click to Re-Verify Live on Horizon &amp; Soroban RPC)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              2026-12-26 production E2E transactions are verifiable on both live Soroban RPC and Horizon Testnet. Older 2026-12-15 transactions remain verifiable on Horizon and Stellar Expert (raw Soroban RPC events roll off after ~7 days / 120,960 ledgers).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Transaction</th>
                  <th className="px-4 py-3">Muxed ID</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Ledger / Date</th>
                  <th className="px-4 py-3">Expected Result</th>
                  <th className="px-4 py-3 text-right">Independent Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {VERIFIED_EXAMPLES.map((item) => {
                  const check = horizonChecks[item.id];
                  return (
                    <tr key={item.id} className="hover:bg-slate-900/40">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{item.label}</div>
                        <div className="max-w-[260px] text-[11px] text-slate-500">
                          {item.purpose}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-cyan-300">
                        {item.muxedId ?? "—"}
                        {item.wAddress && (
                          <button
                            type="button"
                            onClick={() => setDecodeInput(item.wAddress!)}
                            className="ml-2 text-[10px] text-slate-400 underline hover:text-cyan-300"
                          >
                            decode
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono font-medium text-emerald-300 tabular-nums">
                        {item.amount}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-300">
                        #{item.ledger}
                        <div className="text-[11px] text-slate-500">{item.recordedAt}</div>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-slate-300">
                        {item.expectedStatus}
                        {check && (
                          <div
                            className={`mt-1 flex items-center gap-1 text-[10px] ${
                              check.state === "verified"
                                ? "text-emerald-300"
                                : check.state === "error"
                                  ? "text-rose-300"
                                  : "text-cyan-300"
                            }`}
                          >
                            {check.state === "verified" && (
                              <CheckCircle2 className="h-3 w-3" />
                            )}
                            {check.detail}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => verifyOnHorizon(item)}
                            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-500/40"
                          >
                            Verify Live
                          </button>
                          <a
                            href={stellarExpertTxUrl(item.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-400 hover:underline"
                          >
                            {truncateAddress(item.txHash, 5, 5)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
