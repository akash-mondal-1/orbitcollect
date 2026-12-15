import { NextRequest, NextResponse } from "next/server";
import {
  buildSacTransferTransactionXdr,
  isValidStellarAccountAddress,
  usdcToStroops,
} from "@orbitcollect/stellar-core";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      invoiceId?: string;
      fromAddress?: string;
      amountUsdc?: string;
    };

    if (!body.invoiceId || !body.fromAddress || !body.amountUsdc) {
      return NextResponse.json(
        { error: "invoiceId, fromAddress, and amountUsdc are required" },
        { status: 400 }
      );
    }

    const fromAddress = body.fromAddress.trim();
    if (!isValidStellarAccountAddress(fromAddress)) {
      return NextResponse.json(
        { error: "Invalid Stellar payer address (G...)" },
        { status: 400 }
      );
    }

    const store = await getInitializedStore();
    const invoice = await store.getInvoiceById(body.invoiceId);
    if (!invoice) {
      return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
    }
    if (invoice.status === "CANCELLED") {
      return NextResponse.json(
        { error: "Cannot pay a cancelled invoice" },
        { status: 400 }
      );
    }

    const amountStroops = usdcToStroops(body.amountUsdc);
    const cfg = getServerConfig();
    const xdr = await buildSacTransferTransactionXdr({
      rpcUrl: cfg.rpcUrl,
      networkPassphrase: cfg.networkPassphrase,
      tokenContractId: invoice.tokenContractId,
      fromAddress,
      toMuxedAddress: invoice.muxedAddress,
      amountStroops,
    });

    return NextResponse.json({
      unsignedTxXdr: xdr,
      networkPassphrase: cfg.networkPassphrase,
      toMuxedAddress: invoice.muxedAddress,
      amountStroops: amountStroops.toString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
