import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin, getForwardedDutyboundToken, hasApproveScope } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { appendAuditLog, getRunRecord } from "@/db/store";
import { getDutyboundUrl } from "@/server/runs";
import {
  ingestFeedbackRecord,
  ingestUxTelemetryRecord,
  triggerOnlineScoring,
} from "@/telemetry/c2-writer";
import { buildW3cBaggage, buildW3cTraceparent } from "@/telemetry/otel";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  if (!hasApproveScope(session)) {
    return NextResponse.json({ error: "Principal lacks dutybound:approve scope" }, { status: 403 });
  }

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    runId?: string;
    actionHash?: string;
    decision?: string;
    reason?: string;
    seq?: number;
    traceId?: string;
  };
  if (!body.actionHash || !body.decision || !body.reason) {
    return NextResponse.json(
      { error: "actionHash, decision, and reason are required" },
      { status: 400 },
    );
  }

  const startedAt = Date.now();
  const runRow = body.runId ? await getRunRecord(body.runId) : null;
  const traceId = body.traceId ?? runRow?.trace_id ?? "4bf92f3577b34da6a3ce929d0e0e4736";

  const resp = await fetch(`${getDutyboundUrl()}/v1/approvals/${encodeURIComponent(id)}/decide`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getForwardedDutyboundToken(session)}`,
      traceparent: buildW3cTraceparent(traceId),
      baggage: buildW3cBaggage({
        runId: body.runId ?? "unknown",
        tenantId: session.tenantId,
      }),
    },
    body: JSON.stringify({
      action_hash: body.actionHash,
      decision: body.decision,
      reason: body.reason,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    return NextResponse.json(data, { status: resp.status });
  }

  const roundTripMs = Date.now() - startedAt;
  const feedbackId = `fb_${randomBytes(6).toString("hex")}`;
  const now = new Date().toISOString();

  await appendAuditLog({
    eventKind: "approval.decided",
    actorSub: session.sub,
    tenantId: session.tenantId,
    runId: body.runId ?? null,
    approvalId: id,
    traceId,
    metadata: {
      decision: body.decision,
      action_hash: body.actionHash,
      round_trip_ms: roundTripMs,
    },
  });

  await ingestFeedbackRecord({
    record_kind: "feedback",
    feedback_id: feedbackId,
    run_id: body.runId ?? "run_approval",
    seq: body.seq ?? 1,
    trace_id: traceId,
    backend: "dutybound",
    target_kind: "approval",
    approval_id: id,
    rating: body.decision === "approved" ? "up" : "down",
    reason: body.decision === "approved" ? "clear_preview" : "wrong_conclusion",
    reason_code: body.decision === "approved" ? "clear_preview" : "wrong_conclusion",
    tenant_id: session.tenantId,
    created_at: now,
  });

  await ingestUxTelemetryRecord({
    record_kind: "ux_telemetry",
    run_id: body.runId ?? "run_approval",
    trace_id: traceId,
    suite_target: "dutybound",
    ttft_ms: null,
    ttfs_ms: null,
    stop_latency_ms: null,
    approval_round_trip_ms: roundTripMs,
    stream_errors: 0,
    reconnects: 0,
    terminal_state: body.decision === "approved" ? "running" : "rejected",
    created_at: now,
  });

  await triggerOnlineScoring();

  return NextResponse.json({
    ...data,
    feedback_id: feedbackId,
    approval_round_trip_ms: roundTripMs,
  });
}
