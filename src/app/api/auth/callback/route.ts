import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getOidcBaseUrl, SESSION_COOKIE_NAME, signSessionToken } from "@/auth/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieStore = await cookies();
  const pkceRaw = cookieStore.get("cr_pkce")?.value;

  if (!code || !state || !pkceRaw) {
    return NextResponse.json({ error: "Missing OIDC PKCE state or code" }, { status: 400 });
  }
  const pkce = JSON.parse(pkceRaw) as { verifier: string; state: string; redirectUri: string };
  if (pkce.state !== state) {
    return NextResponse.json({ error: "OIDC state mismatch" }, { status: 400 });
  }

  const tokenRes = await fetch(`${getOidcBaseUrl()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      redirect_uri: pkce.redirectUri,
      code_verifier: pkce.verifier,
    }),
  });
  if (!tokenRes.ok) {
    return NextResponse.json({ error: "OIDC token exchange failed" }, { status: 401 });
  }
  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    citeright_token: string;
    expires_in: number;
    principal: {
      sub: string;
      name: string;
      email: string;
      tenant_id: string;
      groups: string[];
      scope: string;
    };
  };

  const sessionJwt = await signSessionToken({
    sub: tokenData.principal.sub,
    name: tokenData.principal.name,
    email: tokenData.principal.email,
    tenantId: tokenData.principal.tenant_id,
    groups: tokenData.principal.groups,
    scope: tokenData.principal.scope,
    accessToken: tokenData.access_token,
    citerightToken: tokenData.citeright_token,
    expiresAt: Date.now() + tokenData.expires_in * 1000,
  });

  const resp = NextResponse.redirect(`${url.origin}/`, 302);
  resp.cookies.delete("cr_pkce");
  resp.cookies.set(SESSION_COOKIE_NAME, sessionJwt, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 28_800,
  });
  return resp;
}
