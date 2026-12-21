import { NextRequest, NextResponse } from "next/server";
import { getAuthSession, requireMerchantAuth } from "@/lib/auth";
import { getInitializedStore } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const store = await getInitializedStore();
    const invoice = await store.getInvoiceById(id);
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    const session = await getAuthSession(req);
    const [rawPayments, auditLogs] = await Promise.all([
      store.listPayments(100, invoice.id),
      session.authenticated ? store.listAuditLogs(50, invoice.id) : Promise.resolve([]),
    ]);

    const payments = rawPayments.map(({ rawEventJson: _raw, ...rest }) => rest);

    return NextResponse.json({ invoice, payments, auditLogs });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireMerchantAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as { action?: string };
    if (body.action !== "cancel") {
      return NextResponse.json(
        { error: "Only action='cancel' is supported" },
        { status: 400 }
      );
    }
    const store = await getInitializedStore();
    const invoice = await store.cancelInvoice(id);
    return NextResponse.json({ invoice });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg === "Invoice not found" ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
