import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { syncVaultEventsOnce } from "@orbitcollect/db";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

function isCronAuthorized(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return false;
  const auth = req.headers.get("authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const a = Buffer.from(token);
  const b = Buffer.from(cronSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized cron trigger" }, { status: 401 });
  }

  try {
    const cfg = getServerConfig();
    const store = await getInitializedStore();
    const report = await syncVaultEventsOnce(store, {
      rpcUrl: cfg.rpcUrl,
      vaultContractId: cfg.vaultContractId,
      tokenContractId: cfg.usdcSacId,
      lookbackLedgers: Number(process.env.INDEXER_LOOKBACK_LEDGERS || "2000"),
    });
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
