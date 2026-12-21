import { NextRequest, NextResponse } from "next/server";
import { createWalletAuthChallenge, resolveRequestDomain } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { address?: string };
    if (!body.address) {
      return NextResponse.json({ error: "address is required" }, { status: 400 });
    }
    const domain = resolveRequestDomain(req);
    const challenge = await createWalletAuthChallenge(body.address.trim(), domain);
    return NextResponse.json(challenge);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = message.includes("not the on-chain vault owner") ? 403 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
