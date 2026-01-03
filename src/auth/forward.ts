import type { NextRequest } from "next/server";
import type { AuthSession } from "./session";

export function assertSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    // Non-browser API callers and curl omit Origin; browser cross-site POSTs always send Origin.
    return true;
  }
  const host = request.headers.get("host");
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function getForwardedCiteRightToken(session: AuthSession): string {
  if (!session.citerightToken) {
    throw new Error("Session is missing an audience-bound CiteRight token (aud=mcp://citeright)");
  }
  return session.citerightToken;
}

export function getForwardedDutyboundToken(session: AuthSession): string {
  if (!session.accessToken) {
    throw new Error("Session is missing a Dutybound bearer token");
  }
  return session.accessToken;
}

export function hasApproveScope(session: AuthSession): boolean {
  return session.scope.split(/\s+/).includes("dutybound:approve");
}
