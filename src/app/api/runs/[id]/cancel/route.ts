import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin, getForwardedDutyboundToken } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { appendAuditLog, getRunRecord } from "@/db/store";
import { getDutyboundUrl } from "@/server/runs";
import { buildW3cBaggage, buildW3cTraceparent, recordC6Span } from "@/telemetry/otel";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const { id } = await context.params;
  const run = await getRunRecord(id);
  if (!run || run.tenant_id !== session.tenantId) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  const startedAt = Date.now();
  const resp = await fetch(`${getDutyboundUrl()}/v1/runs/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${getForwardedDutyboundToken(session)}`,
      traceparent: buildW3cTraceparent(run.trace_id),
      baggage: buildW3cBaggage({ runId: id, tenantId: session.tenantId }),
    },
  });
  const durationMs = Date.now() - startedAt;
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;

  await appendAuditLog({
    eventKind: "run.cancel_requested",
    actorSub: session.sub,
    tenantId: session.tenantId,
    runId: id,
    traceId: run.trace_id,
    metadata: { stop_latency_ms: durationMs, upstream_status: resp.status },
  });

  const now = new Date().toISOString();
  recordC6Span({
    trace_id: run.trace_id,
    span_id: randomBytes(8).toString("hex"),
    parent_span_id: run.trace_id.slice(0, 16),
    name: "controlroom.run.cancel",
    start_time: now,
    end_time: now,
    duration_ms: durationMs,
    status: resp.ok ? "OK" : "ERROR",
    attributes: {
      "gen_ai.provider.name": "dutybound",
      "gen_ai.operation.name": "cancel_run",
      "gen_ai.request.model": "control-plane",
      "gen_ai.response.model": "control-plane",
      "gen_ai.usage.input_tokens": 0,
      "gen_ai.usage.cached_tokens": 0,
      "gen_ai.usage.output_tokens": 0,
      "app.cost_usd": 0,
      "app.cost_inr": 0,
      "app.tenant": session.tenantId,
      "app.run_id": id,
      "app.ux.stop_latency_ms": durationMs,
    },
  });

  return NextResponse.json({ ...data, stop_latency_ms: durationMs }, { status: resp.status });
}
