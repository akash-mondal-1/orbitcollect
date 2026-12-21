import { NextRequest, NextResponse } from "next/server";
import { getInitializedStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const store = await getInitializedStore();
    const limitParam = req.nextUrl.searchParams.get("limit");
    const invoiceId = req.nextUrl.searchParams.get("invoiceId") || undefined;
    const limit = Math.min(200, Math.max(1, Number(limitParam || "50")));
    const rawPayments = await store.listPayments(limit, invoiceId);
    const payments = rawPayments.map(({ rawEventJson: _raw, ...rest }) => rest);
    return NextResponse.json({ payments });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
