import { NextRequest, NextResponse } from "next/server";
import { parseMuxedId, usdcToStroops } from "@orbitcollect/stellar-core";
import { requireMerchantAuth } from "@/lib/auth";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const store = await getInitializedStore();
    const status = req.nextUrl.searchParams.get("status") || undefined;
    const invoices = await store.listInvoices(status);
    return NextResponse.json({ invoices });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireMerchantAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await req.json()) as {
      referenceCode?: string;
      customerLabel?: string;
      description?: string;
      amountUsdc?: string;
      muxedId?: string;
    };

    const referenceCode = body.referenceCode?.trim() || "";
    const customerLabel = body.customerLabel?.trim() || "";
    const description = body.description?.trim() || "";
    const amountUsdc = body.amountUsdc?.trim() || "";

    if (!referenceCode || referenceCode.length > 64) {
      return NextResponse.json(
        { error: "referenceCode is required (1-64 chars)" },
        { status: 400 }
      );
    }
    if (!customerLabel || customerLabel.length > 120) {
      return NextResponse.json(
        { error: "customerLabel is required (1-120 chars)" },
        { status: 400 }
      );
    }
    if (!description || description.length > 500) {
      return NextResponse.json(
        { error: "description is required (1-500 chars)" },
        { status: 400 }
      );
    }

    const expectedAmountStroops = usdcToStroops(amountUsdc);
    const muxedId = body.muxedId ? parseMuxedId(body.muxedId) : undefined;
    const cfg = getServerConfig();
    const store = await getInitializedStore();

    const invoice = await store.createInvoice({
      referenceCode,
      customerLabel,
      description,
      expectedAmountStroops,
      assetCode: cfg.usdcCode,
      assetIssuer: cfg.usdcIssuer,
      tokenContractId: cfg.usdcSacId,
      vaultContractId: cfg.vaultContractId,
      muxedId,
    });

    return NextResponse.json({ invoice }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = msg.toLowerCase().includes("unique") || msg.includes("already") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
