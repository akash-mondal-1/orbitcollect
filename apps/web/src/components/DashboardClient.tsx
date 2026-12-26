"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import type {
  DashboardMetrics,
  IndexerStateRecord,
  InvoiceRecord,
  PaymentRecord,
  WithdrawalRecord,
} from "@orbitcollect/db";
import {
  connectStellarWallet,
  signStellarTransactionXdr,
  submitSignedXdrToRpc,
} from "@/lib/wallet-kit";
import {
  formatIsoDate,
  formatStroops,
  stellarExpertTxUrl,
  stellarLabContractUrl,
  truncateAddress,
} from "@/lib/format";
import { CopyButton } from "./CopyButton";
import { StatusBadge } from "./StatusBadge";

interface VaultPayload {
  network: string;
  networkPassphrase: string;
  storageDriver: string;
  usdcCode: string;
  usdcIssuer: string;
  usdcSacId: string;
  vault: {
    contractId: string;
    owner: string;
    balanceStroops: string;
    latestLedger: number;
  };
  metrics: DashboardMetrics;
  indexerState: IndexerStateRecord;
  withdrawals: WithdrawalRecord[];
}

interface AuthSessionPayload {
  authenticated: boolean;
  merchantAddress: string | null;
  authMode: "wallet_session" | "api_key" | "none";
  vaultOwner: string | null;
  hasApiKeyConfigured: boolean;
}

type ActiveTab = "invoices" | "payments" | "withdrawals";

export function DashboardClient() {
  const [vaultData, setVaultData] = useState<VaultPayload | null>(null);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [session, setSession] = useState<AuthSessionPayload | null>(null);

  const [connectedWallet, setConnectedWallet] = useState<{
    address: string;
    walletName: string;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>("invoices");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [banner, setBanner] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  // Create invoice modal/form
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [refCode, setRefCode] = useState("");
  const [customerLabel, setCustomerLabel] = useState("");
  const [amountUsdc, setAmountUsdc] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);

  // API key auth modal (for headless / wallet-extension-free verification)
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  // Withdrawal form
  const [withdrawRecipient, setWithdrawRecipient] = useState("");
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);

  const refreshAll = useCallback(async () => {
    try {
      const [vaultRes, invRes, payRes, authRes] = await Promise.all([
        fetch("/api/vault", { cache: "no-store" }),
        fetch("/api/invoices", { cache: "no-store" }),
        fetch("/api/payments?limit=50", { cache: "no-store" }),
        fetch("/api/auth/session", { cache: "no-store" }),
      ]);

      if (vaultRes.ok) {
        const vd = (await vaultRes.json()) as VaultPayload;
        setVaultData(vd);
        if (!withdrawRecipient && vd.vault?.owner) {
          setWithdrawRecipient(vd.vault.owner);
        }
      } else {
        let errText = `Backend API returned HTTP ${vaultRes.status}.`;
        try {
          const body = (await vaultRes.json()) as { error?: string };
          if (body.error) errText = body.error;
        } catch {
          // Keep status message
        }
        setBanner({
          type: "error",
          text: `${errText} You can still inspect live on-chain vault state and W... addresses in the Protocol 30 Proof Lab.`,
        });
      }
      if (invRes.ok) {
        const idata = (await invRes.json()) as { invoices: InvoiceRecord[] };
        setInvoices(idata.invoices);
      }
      if (payRes.ok) {
        const pdata = (await payRes.json()) as { payments: PaymentRecord[] };
        setPayments(pdata.payments);
      }
      if (authRes.ok) {
        const sdata = (await authRes.json()) as AuthSessionPayload;
        setSession(sdata);
      }
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load dashboard data",
      });
    } finally {
      setLoading(false);
    }
  }, [withdrawRecipient]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleConnectWallet = async () => {
    try {
      const w = await connectStellarWallet();
      setConnectedWallet(w);
      setWithdrawRecipient((prev) => prev || w.address);
      setBanner({
        type: "info",
        text: `Connected ${w.walletName}: ${truncateAddress(w.address, 8, 6)}`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Wallet connection cancelled",
      });
    }
  };

  const handleWalletSignIn = async () => {
    if (!connectedWallet) {
      await handleConnectWallet();
      return;
    }
    setAuthBusy(true);
    setBanner(null);
    try {
      const chRes = await fetch("/api/auth/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: connectedWallet.address }),
      });
      const chData = await chRes.json();
      if (!chRes.ok) throw new Error(chData.error || "Failed to generate auth challenge");

      const signedTxXdr = await signStellarTransactionXdr({
        unsignedTxXdr: chData.challengeXdr,
        address: connectedWallet.address,
        networkPassphrase: vaultData?.networkPassphrase,
      });

      const verRes = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signedTxXdr,
          challengeToken: chData.challengeToken,
        }),
      });
      const verData = await verRes.json();
      if (!verRes.ok) throw new Error(verData.error || "Signature verification failed");

      setBanner({
        type: "success",
        text: `Merchant session authenticated for vault owner ${truncateAddress(verData.address, 6, 6)}`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Wallet sign-in failed",
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleApiKeyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/auth/api-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKeyInput }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "API key authentication failed");
      setShowApiKeyModal(false);
      setApiKeyInput("");
      setBanner({
        type: "success",
        text: "Authenticated via server-configured MERCHANT_API_KEY.",
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Authentication failed",
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setConnectedWallet(null);
    setBanner({ type: "info", text: "Signed out of merchant session." });
    await refreshAll();
  };

  const handleSyncEvents = async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await fetch("/api/indexer/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Indexer sync failed");
      const r = data.report;
      setBanner({
        type: "success",
        text: `Synced Stellar Testnet ledger #${r.latestLedger}: ${r.eventsFetched} events scanned (${r.processedCount} new, ${r.duplicateCount} already indexed, ${r.unmatchedCount} unmatched).`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to sync Testnet events",
      });
    } finally {
      setSyncing(false);
    }
  };

  const openCreateInvoiceModal = () => {
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    setRefCode(`INV-2026-${suffix}`);
    setCustomerLabel("");
    setAmountUsdc("");
    setDescription("");
    setShowCreateModal(true);
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setBanner(null);
    try {
      const res = await fetch("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referenceCode: refCode,
          customerLabel,
          amountUsdc,
          description,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create invoice");

      setShowCreateModal(false);
      setBanner({
        type: "success",
        text: `Created ${data.invoice.referenceCode} with unique Protocol 30 muxed ID ${data.invoice.muxedId}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Invoice creation failed",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleCancelInvoice = async (id: string, referenceCode: string) => {
    setBanner(null);
    try {
      const res = await fetch(`/api/invoices/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to cancel invoice");
      setBanner({ type: "info", text: `Invoice ${referenceCode} marked CANCELLED.` });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Cancel failed",
      });
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectedWallet) {
      setBanner({
        type: "error",
        text: "Connect the vault owner Stellar wallet first to sign an on-chain withdrawal.",
      });
      return;
    }
    setWithdrawing(true);
    setBanner(null);
    try {
      const prepRes = await fetch("/api/withdrawals/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerAddress: connectedWallet.address,
          recipientAddress: withdrawRecipient,
          amountUsdc: withdrawAmount,
        }),
      });
      const prepData = await prepRes.json();
      if (!prepRes.ok) throw new Error(prepData.error || "Failed to prepare withdrawal");

      const signedTxXdr = await signStellarTransactionXdr({
        unsignedTxXdr: prepData.unsignedTxXdr,
        address: connectedWallet.address,
        networkPassphrase: prepData.networkPassphrase,
      });

      const rpcUrl =
        process.env.NEXT_PUBLIC_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
      const submitted = await submitSignedXdrToRpc({
        signedTxXdr,
        rpcUrl,
        networkPassphrase: prepData.networkPassphrase,
      });

      const recRes = await fetch("/api/withdrawals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txHash: submitted.txHash }),
      });
      const recData = await recRes.json();
      if (!recRes.ok) throw new Error(recData.error || "Withdrawal verification failed");

      setWithdrawAmount("");
      setBanner({
        type: "success",
        text: `Withdrew ${withdrawAmount} USDC on-chain! Confirmed in ledger #${submitted.ledger}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Withdrawal failed",
      });
    } finally {
      setWithdrawing(false);
    }
  };

  const isOwnerConnected =
    connectedWallet && vaultData?.vault?.owner === connectedWallet.address;
  const filteredInvoices =
    statusFilter === "ALL"
      ? invoices
      : invoices.filter((inv) => inv.status === statusFilter);

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <img src="/logo.svg" alt="ORBITCOLLECT" className="h-9 w-9 rounded-lg" />
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight text-white">
                  ORBITCOLLECT
                </span>
                <span className="rounded border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-cyan-300">
                  {vaultData?.network || "TESTNET"} · Protocol 30
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Single Smart Account · Muxed <code className="text-slate-300">W...</code> Invoices · Automated SAC Reconciliation
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/proof-lab"
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:border-cyan-400/50 hover:bg-cyan-500/15"
            >
              Proof Lab
            </Link>

            <button
              type="button"
              onClick={handleSyncEvents}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin text-cyan-400" : "text-slate-400"}`} />
              {syncing ? "Syncing RPC..." : "Sync Testnet Events"}
            </button>

            {connectedWallet ? (
              <div className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs">
                <Wallet className="h-3.5 w-3.5 text-cyan-400" />
                <span className="font-mono text-slate-200">
                  {truncateAddress(connectedWallet.address, 5, 5)}
                </span>
                {isOwnerConnected ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    Vault Owner
                  </span>
                ) : (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                    Read-only
                  </span>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={handleConnectWallet}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/20"
              >
                <Wallet className="h-3.5 w-3.5" />
                Connect Wallet
              </button>
            )}

            {session?.authenticated ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Merchant Auth
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:border-slate-700 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                {isOwnerConnected && (
                  <button
                    type="button"
                    onClick={handleWalletSignIn}
                    disabled={authBusy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {authBusy ? "Signing..." : "Sign In as Owner"}
                  </button>
                )}
                {session?.hasApiKeyConfigured && (
                  <button
                    type="button"
                    onClick={() => setShowApiKeyModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    API Key
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Alert Banner */}
        {banner && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              banner.type === "error"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                : banner.type === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-current opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* 60-Second Protocol 30 Architecture Guide */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              step: "01",
              title: "Single Smart Vault (C...)",
              desc: "All merchant USDC settles into one Soroban contract instead of deploying per-invoice contracts.",
            },
            {
              step: "02",
              title: "Unique W... Per Invoice",
              desc: "Each invoice gets a distinct uint64 muxed ID encoded into a Protocol 30 W... deposit address.",
            },
            {
              step: "03",
              title: "USDC SAC Transfer",
              desc: "Customers pay the W... address directly; Stellar records to_muxed_id in the SAC transfer event.",
            },
            {
              step: "04",
              title: "Idempotent Reconciliation",
              desc: "The indexer matches to_muxed_id to invoices (partial/paid/overpaid) while only the owner can withdraw.",
            },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-slate-800/70 bg-[#0a101d] px-3.5 py-3"
            >
              <div className="flex items-center gap-2">
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                  {item.step}
                </span>
                <span className="text-xs font-semibold text-slate-200">{item.title}</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{item.desc}</p>
            </div>
          ))}
        </section>

        {/* Architecture & Contract Info Strip */}
        {vaultData && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-[#0c1220] px-4 py-3 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <div className="flex items-center gap-2">
                <span className="text-slate-500">Vault Contract:</span>
                <code className="font-mono text-cyan-300">
                  {truncateAddress(vaultData.vault.contractId, 8, 8)}
                </code>
                <CopyButton value={vaultData.vault.contractId} />
                <a
                  href={stellarLabContractUrl(vaultData.vault.contractId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                >
                  Explorer <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-slate-500">On-Chain Owner:</span>
                <code className="font-mono text-slate-200">
                  {truncateAddress(vaultData.vault.owner, 6, 6)}
                </code>
                <CopyButton value={vaultData.vault.owner} />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-slate-500">Asset:</span>
                <span className="font-medium text-slate-200">
                  {vaultData.usdcCode} (SAC {truncateAddress(vaultData.usdcSacId, 5, 5)})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Database className="h-3.5 w-3.5 text-slate-500" />
                {vaultData.storageDriver.toUpperCase()}
              </span>
              <span className="inline-flex items-center gap-1">
                <Activity className="h-3.5 w-3.5 text-emerald-400" />
                Ledger #{vaultData.vault.latestLedger.toLocaleString("en-US")}
              </span>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Live Vault Balance
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {loading || !vaultData
                ? "—"
                : `${formatStroops(vaultData.vault.balanceStroops)} USDC`}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              On-chain <code className="text-slate-400">OrbitCollectVault.balance()</code>
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Verified Collected
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
              {loading || !vaultData
                ? "—"
                : `${formatStroops(vaultData.metrics.totalVerifiedCollectedStroops)} USDC`}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Across {vaultData?.metrics.verifiedPaymentCount ?? 0} verified SAC transfer events
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Invoices Status
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {loading || !vaultData ? "—" : vaultData.metrics.totalInvoices}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {vaultData
                ? `${vaultData.metrics.paidInvoices} paid · ${vaultData.metrics.pendingInvoices} pending · ${vaultData.metrics.partialInvoices + vaultData.metrics.overpaidInvoices} variance`
                : "Loading..."}
            </p>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Indexer Checkpoint
            </p>
            <p className="mt-2 font-mono text-2xl font-semibold text-cyan-300 tabular-nums">
              {loading || !vaultData
                ? "—"
                : `#${vaultData.indexerState.lastLedger.toLocaleString("en-US")}`}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Last sync: {formatIsoDate(vaultData?.indexerState.lastSyncedAt)}
            </p>
          </div>
        </section>

        {/* Action Bar + Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            {(
              [
                ["invoices", `Invoices (${invoices.length})`],
                ["payments", `Verified Payments (${payments.length})`],
                ["withdrawals", `Vault & Withdrawals (${vaultData?.withdrawals.length ?? 0})`],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  activeTab === tabId
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {activeTab === "invoices" && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                <option value="ALL">All statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="PARTIAL">PARTIAL</option>
                <option value="PAID">PAID</option>
                <option value="OVERPAID">OVERPAID</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
            )}

            <button
              type="button"
              onClick={() => {
                if (!session?.authenticated) {
                  setBanner({
                    type: "info",
                    text: "Sign in as Vault Owner (or via API Key) to create new invoices.",
                  });
                  return;
                }
                openCreateInvoiceModal();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-cyan-500"
            >
              <Plus className="h-4 w-4" />
              New Invoice
            </button>
          </div>
        </div>

        {/* Tab 1: Invoices */}
        {activeTab === "invoices" && (
          <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0c1220]">
            {filteredInvoices.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-sm font-medium text-slate-300">
                  No invoices recorded yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Authenticate as the vault owner and create an invoice to generate a unique Protocol 30 `W...` address.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Invoice</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Muxed ID</th>
                      <th className="px-4 py-3">Payment Address (W...)</th>
                      <th className="px-4 py-3 text-right">Received / Expected</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.id} className="transition hover:bg-slate-900/40">
                        <td className="px-4 py-3">
                          <Link
                            href={`/pay/${inv.id}`}
                            className="font-mono font-medium text-cyan-300 hover:underline"
                          >
                            {inv.referenceCode}
                          </Link>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {formatIsoDate(inv.createdAt)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-200">
                            {inv.customerLabel}
                          </div>
                          <div className="max-w-[200px] truncate text-[11px] text-slate-500">
                            {inv.description}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {inv.muxedId}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <code className="font-mono text-[11px] text-slate-300">
                              {truncateAddress(inv.muxedAddress, 8, 8)}
                            </code>
                            <CopyButton value={inv.muxedAddress} />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          <div>
                            <span className="text-white">
                              {formatStroops(inv.receivedAmountStroops)}
                            </span>
                            <span className="text-slate-500">
                              {" "}
                              / {formatStroops(inv.expectedAmountStroops)} USDC
                            </span>
                          </div>
                          {(() => {
                            const exp = Number(inv.expectedAmountStroops);
                            const rec = Number(inv.receivedAmountStroops);
                            const pct = exp > 0 ? Math.min(100, Math.round((rec / exp) * 100)) : 0;
                            const barColor =
                              inv.status === "PAID"
                                ? "bg-emerald-400"
                                : inv.status === "OVERPAID"
                                  ? "bg-violet-400"
                                  : inv.status === "PARTIAL"
                                    ? "bg-sky-400"
                                    : "bg-slate-700";
                            return (
                              <div className="ml-auto mt-1.5 h-1 w-28 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className={`h-full transition-all ${barColor}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={inv.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <Link
                              href={`/pay/${inv.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-500/50 hover:text-white"
                            >
                              Checkout <ArrowUpRight className="h-3 w-3" />
                            </Link>
                            {session?.authenticated &&
                              (inv.status === "PENDING" || inv.status === "PARTIAL") && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCancelInvoice(inv.id, inv.referenceCode)
                                  }
                                  className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/10"
                                >
                                  Cancel
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Payments */}
        {activeTab === "payments" && (
          <section className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0c1220]">
            {payments.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-sm font-medium text-slate-300">
                  No SAC transfer events indexed yet
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Click &ldquo;Sync Testnet Events&rdquo; after sending a Testnet USDC payment to any `W...` invoice address.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Ledger Time</th>
                      <th className="px-4 py-3">Invoice</th>
                      <th className="px-4 py-3">Muxed ID</th>
                      <th className="px-4 py-3">Payer</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">Verification</th>
                      <th className="px-4 py-3 text-right">On-Chain Proof</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {payments.map((p) => (
                      <tr key={p.id} className="transition hover:bg-slate-900/40">
                        <td className="px-4 py-3 text-slate-300">
                          <div>{formatIsoDate(p.ledgerClosedAt)}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            Ledger #{p.ledger}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {p.invoiceId ? (
                            <Link
                              href={`/pay/${p.invoiceId}`}
                              className="font-mono font-medium text-cyan-300 hover:underline"
                            >
                              {p.invoiceReferenceCode || p.invoiceId.slice(0, 8)}
                            </Link>
                          ) : (
                            <span className="text-slate-500">Unmatched</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {p.toMuxedId ?? "—"}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {truncateAddress(p.fromAddress, 6, 6)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium text-emerald-300 tabular-nums">
                          {formatStroops(p.amountStroops)} USDC
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={p.verificationStatus} />
                          {p.verificationNotes && (
                            <div className="mt-1 max-w-[220px] truncate text-[11px] text-slate-500">
                              {p.verificationNotes}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <a
                            href={stellarExpertTxUrl(p.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-400 hover:underline"
                          >
                            {truncateAddress(p.txHash, 6, 6)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Vault & Withdrawals */}
        {activeTab === "withdrawals" && (
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-5 lg:col-span-2">
              <h2 className="text-sm font-semibold text-white">
                Merchant-Authorized Withdrawal
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Withdrawals invoke `OrbitCollectVault.withdraw(token, to, amount)` on-chain. Only the configured owner address can authorize transfers.
              </p>

              <form onSubmit={handleWithdraw} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    Recipient Address (`G...`)
                  </label>
                  <input
                    type="text"
                    required
                    value={withdrawRecipient}
                    onChange={(e) => setWithdrawRecipient(e.target.value)}
                    placeholder="G..."
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    Amount (USDC)
                  </label>
                  <input
                    type="text"
                    required
                    value={withdrawAmount}
                    onChange={(e) => setWithdrawAmount(e.target.value)}
                    placeholder="1.00"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                  {vaultData && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Available on-chain: {formatStroops(vaultData.vault.balanceStroops)} USDC
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={withdrawing || !isOwnerConnected || !session?.authenticated}
                  className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {withdrawing
                    ? "Signing & Confirming On-Chain..."
                    : !isOwnerConnected
                      ? "Connect Vault Owner Wallet to Withdraw"
                      : !session?.authenticated
                        ? "Sign In as Vault Owner First"
                        : "Sign & Withdraw USDC"}
                </button>
              </form>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0c1220] lg:col-span-3">
              <div className="border-b border-slate-800 px-5 py-3.5">
                <h2 className="text-sm font-semibold text-white">
                  Confirmed Vault Withdrawals
                </h2>
              </div>
              {!vaultData || vaultData.withdrawals.length === 0 ? (
                <div className="px-6 py-12 text-center text-xs text-slate-500">
                  No withdrawals recorded from this dashboard yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-900/60 text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Time</th>
                        <th className="px-4 py-3">Recipient</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Transaction</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {vaultData.withdrawals.map((w) => (
                        <tr key={w.id}>
                          <td className="px-4 py-3 text-slate-300">
                            <div>{formatIsoDate(w.createdAt)}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              Ledger #{w.ledger}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-300">
                            {truncateAddress(w.recipientAddress, 6, 6)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-medium text-white tabular-nums">
                            {formatStroops(w.amountStroops)} USDC
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge status={w.status} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <a
                              href={stellarExpertTxUrl(w.txHash)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-400 hover:underline"
                            >
                              {truncateAddress(w.txHash, 6, 6)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Honest Boundary Note */}
        <footer className="rounded-xl border border-slate-800/70 bg-[#0a0f1c] px-4 py-3 text-[11px] text-slate-500">
          <strong className="text-slate-300">Architecture Note:</strong>{" "}
          On-chain USDC settlement &amp; custody occur inside Stellar Testnet SAC and{" "}
          <code className="text-slate-400">OrbitCollectVault</code>. Protocol 30{" "}
          <code className="text-slate-400">W...</code> transfers do not automatically invoke a callback on the vault contract; ORBITCOLLECT&apos;s indexer observes SAC{" "}
          <code className="text-slate-400">transfer</code> events via Soroban RPC{" "}
          <code className="text-slate-400">getEvents</code>, verifies{" "}
          <code className="text-slate-400">to_muxed_id</code>, and reconciles invoice state idempotently off-chain.
        </footer>
      </main>

      {/* Create Invoice Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c1220] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                Create Muxed USDC Invoice
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Generates a unique uint64 muxed ID and Protocol 30 `W...` deposit address bound to the single vault contract.
            </p>

            <form onSubmit={handleCreateInvoice} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Invoice Reference
                </label>
                <input
                  type="text"
                  required
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Customer / Payer Label
                </label>
                <input
                  type="text"
                  required
                  value={customerLabel}
                  onChange={(e) => setCustomerLabel(e.target.value)}
                  placeholder="Acme Marketplace"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Expected Amount (USDC)
                </label>
                <input
                  type="text"
                  required
                  value={amountUsdc}
                  onChange={(e) => setAmountUsdc(e.target.value)}
                  placeholder="2.50"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Description
                </label>
                <textarea
                  required
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Order #4821 — Digital settlement"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  {creating ? "Generating W... Address" : "Create Invoice"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* API Key Modal */}
      {showApiKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0c1220] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Merchant API Key Sign-In
              </h3>
              <button
                type="button"
                onClick={() => setShowApiKeyModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              For headless or extension-free testing using the server&apos;s `MERCHANT_API_KEY`. On-chain withdrawals still require a wallet signature.
            </p>
            <form onSubmit={handleApiKeyLogin} className="mt-4 space-y-3">
              <input
                type="password"
                required
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Enter MERCHANT_API_KEY"
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {authBusy ? "Verifying..." : "Authenticate"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
