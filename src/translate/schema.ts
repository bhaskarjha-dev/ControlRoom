import { z } from "zod";

export const RunStateSchema = z.enum([
  "created",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
  "cancelled",
  "rejected",
]);
export type RunState = z.infer<typeof RunStateSchema>;

export const A2ATaskStateSchema = z.enum([
  "submitted",
  "working",
  "completed",
  "failed",
  "canceled",
  "rejected",
  "input-required",
]);
export type A2ATaskState = z.infer<typeof A2ATaskStateSchema>;

export const RiskLevelSchema = z.enum(["low", "medium", "high", "critical"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const TextSpanSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    text: z.string().optional(),
  })
  .strict();
export type TextSpan = z.infer<typeof TextSpanSchema>;

export const CitationSchema = z
  .object({
    doc_id: z.string().min(1),
    clause_id: z.string().min(1),
    span: TextSpanSchema,
    asOf: z.string().min(1).optional(),
    as_of: z.string().min(1).optional(),
    quote: z.string().min(1),
    link_url: z.string().optional(),
    snapshot_tag: z.string().optional(),
    disclaimer: z.string().optional(),
    tenant_id: z.string().optional(),
  })
  .strict()
  .transform((val) => ({
    ...val,
    asOf: val.asOf ?? val.as_of ?? "unknown",
  }));
export type Citation = z.infer<typeof CitationSchema>;

export const ApprovalPreviewSchema = z
  .object({
    system: z.string().min(1),
    operation: z.string().min(1),
    title: z.string().min(1),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  })
  .strict();
export type ApprovalPreview = z.infer<typeof ApprovalPreviewSchema>;

export const UsageCallSchema = z
  .object({
    operation: z.string().min(1),
    alias: z.string().min(1),
    resolved_model: z.string().min(1),
  })
  .strict();

export const UsagePayloadSchema = z
  .object({
    input_tokens: z.number().int().nonnegative(),
    cached_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cost_inr: z.number().nonnegative(),
    latency_ms: z.number().nonnegative(),
    calls: z.array(UsageCallSchema).optional(),
  })
  .strict();
export type UsagePayload = z.infer<typeof UsagePayloadSchema>;

const BaseEnvelopeSchema = z.object({
  run_id: z.string().min(3),
  seq: z.number().int().positive(),
  timestamp: z.string().min(10),
  trace_id: z.string().regex(/^[0-9a-f]{32}$/),
});

export const RunStartedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("run.started"),
  payload: z
    .object({
      tenant_id: z.string().min(1),
      backend: z.enum(["dutybound", "citeright"]),
      origin: z.string().optional(),
      a2a_state: A2ATaskStateSchema.optional(),
      snapshot_tag: z.string().optional(),
      as_of: z.string().optional(),
      disclaimer: z.string().optional(),
    })
    .strict(),
}).strict();

export const RunResumedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("run.resumed"),
  payload: z
    .object({
      from_seq: z.number().int().nonnegative(),
      reason: z.string().min(1),
    })
    .strict(),
}).strict();

export const TextDeltaEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("text.delta"),
  payload: z
    .object({
      delta: z.string(),
    })
    .strict(),
}).strict();

export const ToolCallStartedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("tool_call.started"),
  payload: z
    .object({
      tool_call_id: z.string().min(1),
      tool_name: z.string().min(1),
      redacted_args: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
    })
    .strict(),
}).strict();

export const ToolCallFinishedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("tool_call.finished"),
  payload: z
    .object({
      tool_call_id: z.string().min(1),
      tool_name: z.string().min(1),
      status: z.enum(["completed", "failed"]),
      duration_ms: z.number().nonnegative(),
      result_summary: z.string(),
      idempotency_key: z.string().optional(),
      approval_id: z.string().optional(),
    })
    .strict(),
}).strict();

export const ApprovalRequestedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("approval.requested"),
  payload: z
    .object({
      approval_id: z.string().min(1),
      action_hash: z.string().min(8),
      tool_name: z.string().min(1),
      preview: ApprovalPreviewSchema,
      risk: RiskLevelSchema,
      expires_at: z.string().min(10),
      citation: CitationSchema.optional(),
      a2a_state: z.literal("working").optional(),
    })
    .strict(),
}).strict();

export const ApprovalDecidedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("approval.decided"),
  payload: z
    .object({
      approval_id: z.string().min(1),
      action_hash: z.string().min(8),
      approver_sub: z.string().min(1),
      decision: z.enum(["approved", "rejected"]),
      reason: z.string().min(1),
      receipt_jti: z.string().optional(),
    })
    .strict(),
}).strict();

export const CitationEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("citation"),
  payload: CitationSchema,
}).strict();

export const UsageEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("usage"),
  payload: UsagePayloadSchema,
}).strict();

export const ErrorEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("error"),
  payload: z
    .object({
      reason_code: z.string().min(1),
      message: z.string().min(1),
      retryable: z.boolean(),
    })
    .strict(),
}).strict();

export const RunFinishedEventSchema = BaseEnvelopeSchema.extend({
  type: z.literal("run.finished"),
  payload: z
    .object({
      state: z.enum(["completed", "cancelled", "failed", "rejected"]),
      reason_code: z.string().optional(),
      refused: z.boolean().optional(),
      refusal_code: z.string().nullable().optional(),
    })
    .strict(),
}).strict();

export const RunEventSchema = z.discriminatedUnion("type", [
  RunStartedEventSchema,
  RunResumedEventSchema,
  TextDeltaEventSchema,
  ToolCallStartedEventSchema,
  ToolCallFinishedEventSchema,
  ApprovalRequestedEventSchema,
  ApprovalDecidedEventSchema,
  CitationEventSchema,
  UsageEventSchema,
  ErrorEventSchema,
  RunFinishedEventSchema,
]);

export type RunEvent = z.infer<typeof RunEventSchema>;

export const KNOWN_RUN_EVENT_TYPES = new Set<string>([
  "run.started",
  "run.resumed",
  "text.delta",
  "tool_call.started",
  "tool_call.finished",
  "approval.requested",
  "approval.decided",
  "citation",
  "usage",
  "error",
  "run.finished",
]);

export type ParsedRunEventFrame =
  | { kind: "event"; event: RunEvent }
  | { kind: "unknown"; eventName: string }
  | { kind: "invalid"; eventName: string; message: string };

export function parseRunEventFrame(rawJson: unknown, sseEventName?: string): ParsedRunEventFrame {
  const candidateObj =
    typeof rawJson === "object" && rawJson !== null ? (rawJson as Record<string, unknown>) : null;
  const declaredType =
    typeof candidateObj?.type === "string"
      ? candidateObj.type
      : typeof sseEventName === "string"
        ? sseEventName
        : "";

  if (!declaredType || !KNOWN_RUN_EVENT_TYPES.has(declaredType)) {
    return { kind: "unknown", eventName: declaredType || "unknown" };
  }

  const parsed = RunEventSchema.safeParse(rawJson);
  if (!parsed.success) {
    return {
      kind: "invalid",
      eventName: declaredType,
      message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    };
  }
  return { kind: "event", event: parsed.data };
}

export const ReasonCodeSchema = z.enum([
  "wrong_conclusion",
  "unsupported_citation",
  "wrong_span",
  "source_out_of_date",
  "wrong_owner",
  "latency_too_slow",
  "bad_tool_call",
  "wrong_refusal",
  "accurate_citation",
  "clear_preview",
  "other",
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const FeedbackRecordSchema = z
  .object({
    record_kind: z.literal("feedback"),
    feedback_id: z.string().regex(/^fb_[A-Za-z0-9_-]+$/),
    run_id: z.string().min(3),
    seq: z.number().int().nonnegative(),
    trace_id: z.string().regex(/^[0-9a-f]{32}$/),
    backend: z.enum(["dutybound", "citeright"]),
    target_kind: z.enum(["answer", "approval", "citation", "tool_call"]),
    approval_id: z.string().nullable(),
    rating: z.enum(["up", "down"]),
    reason: ReasonCodeSchema,
    reason_code: ReasonCodeSchema,
    tenant_id: z.string().min(1),
    created_at: z.string().min(10),
  })
  .strict();
export type FeedbackRecord = z.infer<typeof FeedbackRecordSchema>;

export const UxTelemetryRecordSchema = z
  .object({
    record_kind: z.literal("ux_telemetry"),
    run_id: z.string().min(3),
    trace_id: z.string().regex(/^[0-9a-f]{32}$/),
    suite_target: z.enum(["dutybound", "citeright"]),
    ttft_ms: z.number().nonnegative().nullable(),
    ttfs_ms: z.number().nonnegative().nullable(),
    stop_latency_ms: z.number().nonnegative().nullable(),
    approval_round_trip_ms: z.number().nonnegative().nullable(),
    stream_errors: z.number().int().nonnegative(),
    reconnects: z.number().int().nonnegative(),
    terminal_state: z.enum([
      "completed",
      "cancelled",
      "failed",
      "rejected",
      "awaiting_approval",
      "running",
    ]),
    created_at: z.string().min(10),
  })
  .strict();
export type UxTelemetryRecord = z.infer<typeof UxTelemetryRecordSchema>;
