import { NextRequest, NextResponse } from "next/server";
import { verifySubmittedWithdrawTransaction } from "@orbitcollect/stellar-core";
import { requireMerchantAuth } from "@/lib/auth";
import { getInitializedStore } from "@/lib/db";
import { getServerConfig } from "@/lib/server-config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const store = await getInitializedStore();
    const withdrawals = await store.listWithdrawals(50);
    return NextResponse.json({ withdrawals });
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
    const body = (await req.json()) as { txHash?: string };
    const txHash = body.txHash?.trim();
    if (!txHash || !/^[a-fA-F0-9]{64}$/.test(txHash)) {
      return NextResponse.json(
        { error: "Valid 64-char hex txHash is required" },
        { status: 400 }
      );
    }

    const cfg = getServerConfig();
    const verified = await verifySubmittedWithdrawTransaction({
      rpcUrl: cfg.rpcUrl,
      txHash,
      expectedVaultContractId: cfg.vaultContractId,
      expectedTokenContractId: cfg.usdcSacId,
    });

    const store = await getInitializedStore();
    const withdrawal = await store.recordWithdrawal({
      txHash: verified.txHash,
      ledger: verified.ledger,
      vaultContractId: cfg.vaultContractId,
      tokenContractId: cfg.usdcSacId,
      recipientAddress: verified.toAddress,
      amountStroops: verified.amountStroops,
    });

    return NextResponse.json({ withdrawal }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
