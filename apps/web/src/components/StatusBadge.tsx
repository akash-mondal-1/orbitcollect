"use client";

const STYLES: Record<string, string> = {
  PAID: "bg-emerald-500/10 text-emerald-300 border-emerald-500/25",
  VERIFIED: "bg-emerald-500/10 text-emerald-300 border-emerald-500/25",
  CONFIRMED: "bg-emerald-500/10 text-emerald-300 border-emerald-500/25",
  PENDING: "bg-amber-500/10 text-amber-300 border-amber-500/25",
  PARTIAL: "bg-sky-500/10 text-sky-300 border-sky-500/25",
  OVERPAID: "bg-violet-500/10 text-violet-300 border-violet-500/25",
  UNMATCHED: "bg-orange-500/10 text-orange-300 border-orange-500/25",
  CANCELLED: "bg-slate-500/10 text-slate-400 border-slate-500/25",
  FAILED: "bg-rose-500/10 text-rose-300 border-rose-500/25",
  REJECTED: "bg-rose-500/10 text-rose-300 border-rose-500/25",
};

export function StatusBadge({ status }: { status: string }) {
  const cls =
    STYLES[status] || "bg-slate-500/10 text-slate-300 border-slate-500/25";
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-wide ${cls}`}
    >
      {status}
    </span>
  );
}
