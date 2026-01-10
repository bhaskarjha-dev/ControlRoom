import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { listSessionsForTenant, upsertSession } from "@/db/store";

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const sessions = await listSessionsForTenant(session.tenantId);
  return NextResponse.json({ sessions });
}

export async function POST(request: NextRequest) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    id?: string;
    title?: string;
    backend?: string;
    activeRunId?: string | null;
  };
  const id = body.id?.trim() || `sess_${randomBytes(4).toString("hex")}`;
  const title = body.title?.trim() || `Review Session (${session.tenantId})`;
  const backend = body.backend === "citeright" ? "citeright" : "dutybound";
  const saved = await upsertSession({
    id,
    title,
    principalSub: session.sub,
    tenantId: session.tenantId,
    backend,
    activeRunId: body.activeRunId ?? null,
  });
  return NextResponse.json({ session: saved }, { status: 201 });
}
