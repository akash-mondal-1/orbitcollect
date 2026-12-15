import { NextRequest, NextResponse } from "next/server";
import {
  buildWithdrawTransactionXdr,
  isValidStellarAccountAddress,
  readVaultOnChainState,
  usdcToStroops,
} from "@orbitcollect/stellar-core";
import { requireMerchantAuth } from "@/lib/auth";
import { getServerConfig } from "@/lib/server-config";

export async function POST(req: NextRequest) {
  const auth = await requireMerchantAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await req.json()) as {
      ownerAddress?: string;
      recipientAddress?: string;
      amountUsdc?: string;
    };

    if (!body.ownerAddress || !body.recipientAddress || !body.amountUsdc) {
      return NextResponse.json(
        { error: "ownerAddress, recipientAddress, and amountUsdc are required" },
        { status: 400 }
      );
    }

    const ownerAddress = body.ownerAddress.trim();
    const recipientAddress = body.recipientAddress.trim();
    if (!isValidStellarAccountAddress(ownerAddress)) {
      return NextResponse.json({ error: "Invalid ownerAddress" }, { status: 400 });
    }
    if (!isValidStellarAccountAddress(recipientAddress)) {
      return NextResponse.json({ error: "Invalid recipientAddress" }, { status: 400 });
    }

    const amountStroops = usdcToStroops(body.amountUsdc);
    const cfg = getServerConfig();
    const state = await readVaultOnChainState({
      rpcUrl: cfg.rpcUrl,
      networkPassphrase: cfg.networkPassphrase,
      vaultContractId: cfg.vaultContractId,
      tokenContractId: cfg.usdcSacId,
    });

    if (ownerAddress !== state.owner) {
      return NextResponse.json(
        { error: `Connected wallet is not the on-chain vault owner (${state.owner})` },
        { status: 403 }
      );
    }
    if (amountStroops > state.balanceStroops) {
      return NextResponse.json(
        {
          error: `Requested withdrawal (${amountStroops.toString()} stroops) exceeds vault balance (${state.balanceStroops.toString()} stroops)`,
        },
        { status: 400 }
      );
    }

    const unsignedTxXdr = await buildWithdrawTransactionXdr({
      rpcUrl: cfg.rpcUrl,
      networkPassphrase: cfg.networkPassphrase,
      vaultContractId: cfg.vaultContractId,
      tokenContractId: cfg.usdcSacId,
      ownerAddress,
      recipientAddress,
      amountStroops,
    });

    return NextResponse.json({
      unsignedTxXdr,
      networkPassphrase: cfg.networkPassphrase,
      amountStroops: amountStroops.toString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 }
    );
  }
}
