import { NextRequest, NextResponse } from "next/server";
import {
  resolveRequestDomain,
  SESSION_COOKIE_NAME,
  verifyWalletAuthChallenge,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      signedTxXdr?: string;
      challengeToken?: string;
    };
    if (!body.signedTxXdr || !body.challengeToken) {
      return NextResponse.json(
        { error: "signedTxXdr and challengeToken are required" },
        { status: 400 }
      );
    }

    const expectedDomain = resolveRequestDomain(req);
    const { sessionToken, address } = await verifyWalletAuthChallenge({
      signedTxXdr: body.signedTxXdr,
      challengeToken: body.challengeToken,
      expectedDomain,
    });

    const res = NextResponse.json({ authenticated: true, address, authMode: "wallet_session" });
    res.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 401 }
    );
  }
}
