import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getForwardedDutyboundToken } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { getRunRecord } from "@/db/store";
import { createRunSseStream, ensureBackgroundPump } from "@/server/runs";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const { id } = await context.params;
  const run = await getRunRecord(id);
  if (!run || run.tenant_id !== session.tenantId) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  const afterParam = request.nextUrl.searchParams.get("after");
  const lastEventId = request.headers.get("last-event-id");
  const afterSeq = Math.max(
    0,
    Number.parseInt(afterParam ?? "0", 10) || 0,
    Number.parseInt(lastEventId ?? "0", 10) || 0,
  );

  if (
    run.backend === "dutybound" &&
    !["completed", "cancelled", "failed", "rejected"].includes(run.state)
  ) {
    ensureBackgroundPump(
      run.run_id,
      run.trace_id,
      run.tenant_id,
      getForwardedDutyboundToken(session),
    );
  }

  const stream = createRunSseStream({
    runId: run.run_id,
    afterSeq,
    signal: request.signal,
    emitResumeEvent: afterSeq > 0,
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "x-controlroom-run-id": run.run_id,
    },
  });
}
