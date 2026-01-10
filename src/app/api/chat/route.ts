import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  getForwardedCiteRightToken,
  getForwardedDutyboundToken,
} from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { createRunSseStream, startDutyboundRunAndPump, streamCiteRightRun } from "@/server/runs";

export async function POST(request: NextRequest) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    query?: string;
    backend?: string;
    sessionId?: string | null;
    scenario?: string;
    asOf?: string;
  };
  const query = (body.query ?? "").trim();
  if (!query) {
    return NextResponse.json({ error: "query is required" }, { status: 400 });
  }
  const backend = body.backend === "citeright" ? "citeright" : "dutybound";
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : null;

  if (backend === "citeright") {
    const token = getForwardedCiteRightToken(session);
    const { runId, traceId, stream } = await streamCiteRightRun({
      query,
      asOf: body.asOf,
      sessionId,
      principalSub: session.sub,
      tenantId: session.tenantId,
      citerightToken: token,
      signal: request.signal,
    });
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "x-controlroom-run-id": runId,
        "x-controlroom-trace-id": traceId,
      },
    });
  }

  const dutyToken = getForwardedDutyboundToken(session);
  const { runId, traceId } = await startDutyboundRunAndPump({
    query,
    scenario: body.scenario,
    sessionId,
    principalSub: session.sub,
    tenantId: session.tenantId,
    dutyboundToken: dutyToken,
  });

  const stream = createRunSseStream({
    runId,
    afterSeq: 0,
    signal: request.signal,
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "x-controlroom-run-id": runId,
      "x-controlroom-trace-id": traceId,
    },
  });
}
