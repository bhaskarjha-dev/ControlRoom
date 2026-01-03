import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { createPkcePair, getOidcBaseUrl } from "@/auth/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const userId = url.searchParams.get("user") === "user_b" ? "user_b" : "user_a";
  const { verifier, challenge } = createPkcePair();
  const state = crypto.randomUUID();
  const origin = url.origin;
  const redirectUri = `${origin}/api/auth/callback`;

  const cookieStore = await cookies();
  cookieStore.set("cr_pkce", JSON.stringify({ verifier, state, redirectUri }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 300,
  });

  const authUrl = new URL(`${getOidcBaseUrl()}/authorize`);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("user_id", userId);
  authUrl.searchParams.set("audience", "mcp://citeright");

  return NextResponse.redirect(authUrl.toString(), 302);
}
