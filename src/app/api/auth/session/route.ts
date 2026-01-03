import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/auth/forward";
import {
  exchangeDevPrincipalSession,
  getServerSession,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "@/auth/session";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ authenticated: false, principal: null }, { status: 200 });
  }
  return NextResponse.json({
    authenticated: true,
    principal: {
      sub: session.sub,
      name: session.name,
      email: session.email,
      tenantId: session.tenantId,
      groups: session.groups,
      scope: session.scope,
    },
  });
}

export async function POST(request: NextRequest) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin mismatch" }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { userId?: string };
  const userId = body.userId === "user_b" ? "user_b" : "user_a";
  const session = await exchangeDevPrincipalSession(userId);
  const jwt = await signSessionToken(session);

  const resp = NextResponse.json({
    authenticated: true,
    principal: {
      sub: session.sub,
      name: session.name,
      email: session.email,
      tenantId: session.tenantId,
      groups: session.groups,
      scope: session.scope,
    },
  });
  resp.cookies.set(SESSION_COOKIE_NAME, jwt, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 28_800,
  });
  return resp;
}

export async function DELETE(request: NextRequest) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin mismatch" }, { status: 403 });
  }
  const resp = NextResponse.json({ authenticated: false });
  resp.cookies.delete(SESSION_COOKIE_NAME);
  return resp;
}
