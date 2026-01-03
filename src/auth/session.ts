import { createHash, randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "cr_session";

export interface AuthSession {
  sub: string;
  name: string;
  email: string;
  tenantId: string;
  groups: string[];
  scope: string;
  accessToken: string;
  citerightToken: string;
  expiresAt: number;
}

function getAuthSecretKey(): Uint8Array {
  const raw = process.env.AUTH_SECRET ?? "controlroom-local-dev-secret-change-in-prod-32b";
  return createHash("sha256").update(raw).digest();
}

export function getOidcBaseUrl(): string {
  return (process.env.OIDC_ISSUER_URL ?? "http://127.0.0.1:8010/oidc").replace(/\/+$/, "");
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export async function signSessionToken(session: AuthSession): Promise<string> {
  return new SignJWT({
    sub: session.sub,
    name: session.name,
    email: session.email,
    tenantId: session.tenantId,
    groups: session.groups,
    scope: session.scope,
    accessToken: session.accessToken,
    citerightToken: session.citerightToken,
    expiresAt: session.expiresAt,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(getAuthSecretKey());
}

export async function verifySessionToken(token: string): Promise<AuthSession | null> {
  try {
    const { payload } = await jwtVerify(token, getAuthSecretKey());
    if (
      typeof payload.sub !== "string" ||
      typeof payload.tenantId !== "string" ||
      typeof payload.accessToken !== "string" ||
      typeof payload.citerightToken !== "string"
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      name: typeof payload.name === "string" ? payload.name : payload.sub,
      email: typeof payload.email === "string" ? payload.email : "",
      tenantId: payload.tenantId,
      groups: Array.isArray(payload.groups) ? payload.groups.map(String) : [],
      scope: typeof payload.scope === "string" ? payload.scope : "",
      accessToken: payload.accessToken,
      citerightToken: payload.citerightToken,
      expiresAt: typeof payload.expiresAt === "number" ? payload.expiresAt : Date.now() + 3600_000,
    };
  } catch {
    return null;
  }
}

export async function getServerSession(): Promise<AuthSession | null> {
  const store = await cookies();
  const raw = store.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;
  return verifySessionToken(raw);
}

export async function exchangeDevPrincipalSession(
  userId: "user_a" | "user_b",
): Promise<AuthSession> {
  const oidcUrl = getOidcBaseUrl();
  const res = await fetch(`${oidcUrl}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "dev_principal",
      user_id: userId,
      audience: "mcp://citeright",
    }),
  });
  if (!res.ok) {
    throw new Error(`OIDC token exchange failed (${res.status})`);
  }
  const data = (await res.json()) as {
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
  return {
    sub: data.principal.sub,
    name: data.principal.name,
    email: data.principal.email,
    tenantId: data.principal.tenant_id,
    groups: data.principal.groups,
    scope: data.principal.scope,
    accessToken: data.access_token,
    citerightToken: data.citeright_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}
