import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import {
  ingestFeedbackRecord,
  ingestUxTelemetryRecord,
  triggerOnlineScoring,
} from "@/telemetry/c2-writer";

export async function POST(request: NextRequest) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const now = new Date().toISOString();

  if (body.record_kind === "ux_telemetry") {
    try {
      const savedUx = await ingestUxTelemetryRecord({
        record_kind: "ux_telemetry",
        run_id: body.run_id,
        trace_id: body.trace_id,
        suite_target: body.suite_target,
        ttft_ms: body.ttft_ms ?? null,
        ttfs_ms: body.ttfs_ms ?? null,
        stop_latency_ms: body.stop_latency_ms ?? null,
        approval_round_trip_ms: body.approval_round_trip_ms ?? null,
        stream_errors: body.stream_errors ?? 0,
        reconnects: body.reconnects ?? 0,
        terminal_state: body.terminal_state ?? "completed",
        created_at: body.created_at ?? now,
      });
      await triggerOnlineScoring();
      return NextResponse.json({ status: "recorded", record: savedUx }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Invalid ux_telemetry payload" },
        { status: 400 },
      );
    }
  }

  const feedbackId =
    typeof body.feedback_id === "string" && body.feedback_id.startsWith("fb_")
      ? body.feedback_id
      : `fb_${randomBytes(6).toString("hex")}`;

  try {
    const saved = await ingestFeedbackRecord({
      record_kind: "feedback",
      feedback_id: feedbackId,
      run_id: body.run_id,
      seq: body.seq ?? 1,
      trace_id: body.trace_id,
      backend: body.backend ?? "dutybound",
      target_kind: body.target_kind ?? "answer",
      approval_id: body.approval_id ?? null,
      rating: body.rating,
      reason: body.reason_code ?? body.reason ?? "other",
      reason_code: body.reason_code ?? body.reason ?? "other",
      tenant_id: session.tenantId,
      created_at: body.created_at ?? now,
    });
    if (body.trigger_score !== false) {
      await triggerOnlineScoring();
    }
    return NextResponse.json({ status: "recorded", feedback: saved }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid feedback payload" },
      { status: 400 },
    );
  }
}
