"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Wallet,
} from "lucide-react";
import type {
  AuditLogRecord,
  InvoiceRecord,
  PaymentRecord,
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

export function PayClient({ invoiceId }: { invoiceId: string }) {
  const [invoice, setInvoice] = useState<InvoiceRecord | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [payerWallet, setPayerWallet] = useState<{
    address: string;
    walletName: string;
  } | null>(null);
  const [customPayAmount, setCustomPayAmount] = useState("");
  const [paying, setPaying] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const loadInvoice = useCallback(async () => {
    try {
      const res = await fetch(`/api/invoices/${invoiceId}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invoice not found");
      setInvoice(data.invoice);
      setPayments(data.payments);
      setAuditLogs(data.auditLogs);

      const expected = BigInt(data.invoice.expectedAmountStroops);
      const received = BigInt(data.invoice.receivedAmountStroops);
      const remaining = expected > received ? expected - received : expected;
      setCustomPayAmount((prev) => prev || formatStroops(remaining, 2));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoice");
    } finally {
      setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    loadInvoice();
  }, [loadInvoice]);

  useEffect(() => {
    if (!invoice || (invoice.status !== "PENDING" && invoice.status !== "PARTIAL")) {
      return;
    }
    const timer = setInterval(async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      try {
        await fetch("/api/indexer/sync", { method: "POST" });
        await loadInvoice();
      } catch {
        // Ignore transient background poll errors
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [invoice, loadInvoice]);

  const handleConnectPayer = async () => {
    try {
      const w = await connectStellarWallet();
      setPayerWallet(w);
      setNotice({
        type: "info",
        text: `Connected ${w.walletName} (${truncateAddress(w.address, 6, 6)})`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Wallet connection failed",
      });
    }
  };

  const handlePayWithWallet = async () => {
    if (!invoice) return;
    let wallet = payerWallet;
    if (!wallet) {
      try {
        wallet = await connectStellarWallet();
        setPayerWallet(wallet);
      } catch (err) {
        setNotice({
          type: "error",
          text: err instanceof Error ? err.message : "Wallet connection cancelled",
        });
        return;
      }
    }

    setPaying(true);
    setNotice(null);
    try {
      const prepRes = await fetch("/api/pay/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: invoice.id,
          fromAddress: wallet.address,
          amountUsdc: customPayAmount,
        }),
      });
      const prepData = await prepRes.json();
      if (!prepRes.ok) throw new Error(prepData.error || "Failed to prepare USDC transfer");

      const signedTxXdr = await signStellarTransactionXdr({
        unsignedTxXdr: prepData.unsignedTxXdr,
        address: wallet.address,
        networkPassphrase: prepData.networkPassphrase,
      });

      const rpcUrl =
        process.env.NEXT_PUBLIC_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
      const submitted = await submitSignedXdrToRpc({
        signedTxXdr,
        rpcUrl,
        networkPassphrase: prepData.networkPassphrase,
      });

      await fetch("/api/indexer/sync", { method: "POST" });
      await loadInvoice();

      setNotice({
        type: "success",
        text: `USDC payment confirmed in ledger #${submitted.ledger} (${truncateAddress(submitted.txHash, 8, 8)}) and reconciled!`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Payment failed",
      });
    } finally {
      setPaying(false);
    }
  };

  const handleCheckPayment = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/indexer/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync failed");
      await loadInvoice();
      setNotice({
        type: "info",
        text: `Checked Stellar Testnet ledger #${data.report.latestLedger} (${data.report.processedCount} new events).`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Check failed",
      });
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 text-sm text-slate-400">
        Loading invoice payment instructions...
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">
          {error || "Invoice not found"}
        </div>
        <Link
          href="/"
          className="mt-4 inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
        </Link>
      </div>
    );
  }

  const remainingStroops =
    BigInt(invoice.expectedAmountStroops) > BigInt(invoice.receivedAmountStroops)
      ? BigInt(invoice.expectedAmountStroops) - BigInt(invoice.receivedAmountStroops)
      : 0n;

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Merchant Dashboard
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCheckPayment}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Scanning Testnet..." : "Verify On-Chain Status"}
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs ${
              notice.type === "error"
                ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
                : notice.type === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-cyan-500/30 bg-cyan-500/10 text-cyan-200"
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Main Invoice Payment Card */}
        <div className="grid grid-cols-1 gap-6 rounded-2xl border border-slate-800/80 bg-[#0c1220] p-6 md:grid-cols-5">
          <div className="space-y-4 md:col-span-3">
            <div className="flex items-center gap-3">
              <span className="font-mono text-lg font-semibold text-white">
                {invoice.referenceCode}
              </span>
              <StatusBadge status={invoice.status} />
            </div>

            <div className="space-y-1 text-xs text-slate-400">
              <p>
                <span className="text-slate-500">Customer:</span>{" "}
                <span className="text-slate-200">{invoice.customerLabel}</span>
              </p>
              <p>
                <span className="text-slate-500">Description:</span>{" "}
                <span className="text-slate-200">{invoice.description}</span>
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
              <div>
                <p className="text-[11px] text-slate-500">Expected</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-white tabular-nums">
                  {formatStroops(invoice.expectedAmountStroops)} USDC
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Verified Received</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                  {formatStroops(invoice.receivedAmountStroops)} USDC
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Remaining</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-amber-300 tabular-nums">
                  {formatStroops(remainingStroops)} USDC
                </p>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">
                  Protocol 30 Muxed Deposit Address (<code className="text-cyan-300">W...</code>)
                </span>
                <CopyButton value={invoice.muxedAddress} label="Copy W... Address" />
              </div>
              <p className="break-all font-mono text-xs text-cyan-300">
                {invoice.muxedAddress}
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-500">
                <span>
                  Muxed ID: <code className="text-slate-300">{invoice.muxedId}</code>
                </span>
                <span>
                  Base Vault:{" "}
                  <a
                    href={stellarLabContractUrl(invoice.vaultContractId)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-cyan-400 hover:underline"
                  >
                    {truncateAddress(invoice.vaultContractId, 6, 6)}
                  </a>
                </span>
              </div>
            </div>

            {(invoice.status === "PAID" || invoice.status === "OVERPAID") && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  This invoice is reconciled as <strong>{invoice.status}</strong> on Stellar Testnet.
                </span>
              </div>
            )}

            {(invoice.status === "PENDING" || invoice.status === "PARTIAL") && (
              <p className="text-[11px] text-slate-500">
                Watching Stellar Testnet SAC events every 10s for `to_muxed_id = {invoice.muxedId}`.
              </p>
            )}

            {invoice.status !== "CANCELLED" && (
              <div className="space-y-2.5 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={customPayAmount}
                    onChange={(e) => setCustomPayAmount(e.target.value)}
                    aria-label="USDC payment amount"
                    className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handlePayWithWallet}
                    disabled={paying}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500 disabled:opacity-50"
                  >
                    <Wallet className="h-4 w-4" />
                    {paying
                      ? "Submitting USDC Transfer..."
                      : payerWallet
                        ? `Pay ${customPayAmount || "0"} USDC (${truncateAddress(payerWallet.address, 4, 4)})`
                        : "Pay with Stellar Wallet"}
                  </button>
                  {!payerWallet && (
                    <button
                      type="button"
                      onClick={handleConnectPayer}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:text-white"
                    >
                      Connect
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950/70 p-5 md:col-span-2">
            <div className="rounded-xl bg-white p-3">
              <QRCodeSVG value={invoice.muxedAddress} size={168} level="M" />
            </div>
            <p className="mt-3 text-center text-xs font-medium text-slate-300">
              Scan <code className="text-cyan-300">W...</code> Muxed Contract Address
            </p>
            <p className="mt-1 text-center text-[11px] text-slate-500">
              Send Testnet USDC (<code className="text-slate-400">GBBD47...FLA5</code>) via Stellar SAC{" "}
              <code className="text-slate-400">transfer</code>. No memo required.
            </p>
          </div>
        </div>

        {/* Judge CLI Payment Snippet */}
        <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Terminal className="h-4 w-4 text-cyan-400" />
              CLI Testnet Payment Command (for headless verification)
            </div>
            <CopyButton
              value={`npm run pay:testnet -- ${invoice.muxedAddress} ${customPayAmount || formatStroops(invoice.expectedAmountStroops)}`}
              label="Copy Command"
            />
          </div>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
            {`npm run pay:testnet -- ${invoice.muxedAddress} ${customPayAmount || formatStroops(invoice.expectedAmountStroops)}`}
          </pre>
        </div>

        {/* Verified On-Chain Payments for this Invoice */}
        <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#0c1220]">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">
                Verified On-Chain Payment Events ({payments.length})
              </h2>
            </div>
          </div>
          {payments.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              Waiting for SAC `transfer` event with `to_muxed_id = {invoice.muxedId}` on Stellar Testnet.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/70">
              {payments.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="font-mono font-medium text-emerald-300">
                        +{formatStroops(p.amountStroops)} USDC
                      </span>
                      <StatusBadge status={p.verificationStatus} />
                    </div>
                    <p className="text-[11px] text-slate-400">
                      From <code className="text-slate-300">{truncateAddress(p.fromAddress, 6, 6)}</code>{" "}
                      · Ledger #{p.ledger} · {formatIsoDate(p.ledgerClosedAt)}
                    </p>
                    {p.verificationNotes && (
                      <p className="text-[11px] text-slate-500">{p.verificationNotes}</p>
                    )}
                  </div>
                  <a
                    href={stellarExpertTxUrl(p.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-cyan-400 hover:underline"
                  >
                    {truncateAddress(p.txHash, 8, 8)}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Audit Trail */}
        {auditLogs.length > 0 && (
          <div className="rounded-xl border border-slate-800/80 bg-[#0c1220] p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Audit Trail
            </h3>
            <ul className="mt-3 space-y-2 text-xs">
              {auditLogs.map((log) => (
                <li
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/50 pb-2 last:border-0 last:pb-0"
                >
                  <span className="font-mono text-slate-300">{log.action}</span>
                  <span className="text-slate-500">{formatIsoDate(log.createdAt)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
