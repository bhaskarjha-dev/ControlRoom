import type { UIMessage, UIMessageChunk } from "ai";
import {
  type ApprovalPreview,
  type Citation,
  type ParsedRunEventFrame,
  parseRunEventFrame,
  type RiskLevel,
  type RunEvent,
  type UsagePayload,
} from "./schema";

export interface ProjectedToolCall {
  toolCallId: string;
  toolName: string;
  status: "running" | "completed" | "failed";
  redactedArgs: Record<string, string | number | boolean | null>;
  durationMs: number | null;
  resultSummary: string | null;
  idempotencyKey: string | null;
  approvalId: string | null;
  startedAtSeq: number;
  finishedAtSeq: number | null;
}

export interface ProjectedApproval {
  approvalId: string;
  actionHash: string;
  toolName: string;
  preview: ApprovalPreview;
  risk: RiskLevel;
  expiresAt: string;
  citation: Citation | null;
  a2aState: string;
  status: "pending" | "approved" | "rejected";
  approverSub: string | null;
  decisionReason: string | null;
  receiptJti: string | null;
  requestedAtSeq: number;
  decidedAtSeq: number | null;
}

export interface ResumeDivider {
  seq: number;
  fromSeq: number;
  reason: string;
  timestamp: string;
}

export interface ProjectedRunState {
  runId: string | null;
  traceId: string | null;
  tenantId: string | null;
  backend: "dutybound" | "citeright" | null;
  origin: string | null;
  a2aState: string | null;
  snapshotTag: string | null;
  asOf: string | null;
  disclaimer: string | null;
  status:
    | "idle"
    | "created"
    | "running"
    | "awaiting_approval"
    | "completed"
    | "failed"
    | "cancelled"
    | "rejected";
  lastSeq: number;
  unknownEventCount: number;
  duplicateSuppressedCount: number;
  invalidEventCount: number;
  resumedDividers: ResumeDivider[];
  text: string;
  toolCalls: ProjectedToolCall[];
  approvals: ProjectedApproval[];
  citations: Citation[];
  usage: UsagePayload | null;
  error: { reasonCode: string; message: string; retryable: boolean } | null;
  terminalReasonCode: string | null;
  refused: boolean;
  refusalCode: string | null;
}

export interface ControlRoomMessageMetadata {
  runId?: string;
  traceId?: string;
  lastSeq?: number;
  backend?: "dutybound" | "citeright";
}

export type ControlRoomDataTypes = {
  "run-event": RunEvent;
};

export type ControlRoomUIMessage = UIMessage<ControlRoomMessageMetadata, ControlRoomDataTypes>;
export type ControlRoomUIMessageChunk = UIMessageChunk<
  ControlRoomMessageMetadata,
  ControlRoomDataTypes
>;

export function createInitialRunState(): ProjectedRunState {
  return {
    runId: null,
    traceId: null,
    tenantId: null,
    backend: null,
    origin: null,
    a2aState: null,
    snapshotTag: null,
    asOf: null,
    disclaimer: null,
    status: "idle",
    lastSeq: 0,
    unknownEventCount: 0,
    duplicateSuppressedCount: 0,
    invalidEventCount: 0,
    resumedDividers: [],
    text: "",
    toolCalls: [],
    approvals: [],
    citations: [],
    usage: null,
    error: null,
    terminalReasonCode: null,
    refused: false,
    refusalCode: null,
  };
}

function citationKey(c: Citation): string {
  return `${c.doc_id}::${c.clause_id}::${c.span.start}::${c.span.end}`;
}

export function applyParsedRunFrame(
  state: ProjectedRunState,
  frame: ParsedRunEventFrame,
): { nextState: ProjectedRunState; acceptedEvent: RunEvent | null } {
  if (frame.kind === "unknown") {
    return {
      nextState: {
        ...state,
        unknownEventCount: state.unknownEventCount + 1,
      },
      acceptedEvent: null,
    };
  }
  if (frame.kind === "invalid") {
    return {
      nextState: {
        ...state,
        invalidEventCount: state.invalidEventCount + 1,
        error: {
          reasonCode: "invalid_run_event",
          message: frame.message,
          retryable: false,
        },
      },
      acceptedEvent: null,
    };
  }

  const event = frame.event;
  if (event.seq <= state.lastSeq) {
    return {
      nextState: {
        ...state,
        duplicateSuppressedCount: state.duplicateSuppressedCount + 1,
      },
      acceptedEvent: null,
    };
  }

  const base: ProjectedRunState = {
    ...state,
    runId: event.run_id,
    traceId: event.trace_id,
    lastSeq: event.seq,
  };

  switch (event.type) {
    case "run.started":
      return {
        nextState: {
          ...base,
          tenantId: event.payload.tenant_id,
          backend: event.payload.backend,
          origin: event.payload.origin ?? state.origin,
          a2aState: event.payload.a2a_state ?? "working",
          snapshotTag: event.payload.snapshot_tag ?? state.snapshotTag,
          asOf: event.payload.as_of ?? state.asOf,
          disclaimer: event.payload.disclaimer ?? state.disclaimer,
          status: "running",
        },
        acceptedEvent: event,
      };

    case "run.resumed":
      return {
        nextState: {
          ...base,
          resumedDividers: [
            ...state.resumedDividers,
            {
              seq: event.seq,
              fromSeq: event.payload.from_seq,
              reason: event.payload.reason,
              timestamp: event.timestamp,
            },
          ],
          status: state.status === "idle" ? "running" : state.status,
        },
        acceptedEvent: event,
      };

    case "text.delta":
      return {
        nextState: {
          ...base,
          text: `${state.text}${event.payload.delta}`,
        },
        acceptedEvent: event,
      };

    case "tool_call.started": {
      const exists = state.toolCalls.some((t) => t.toolCallId === event.payload.tool_call_id);
      if (exists) {
        return {
          nextState: {
            ...base,
            duplicateSuppressedCount: state.duplicateSuppressedCount + 1,
          },
          acceptedEvent: event,
        };
      }
      return {
        nextState: {
          ...base,
          toolCalls: [
            ...state.toolCalls,
            {
              toolCallId: event.payload.tool_call_id,
              toolName: event.payload.tool_name,
              status: "running",
              redactedArgs: event.payload.redacted_args,
              durationMs: null,
              resultSummary: null,
              idempotencyKey: null,
              approvalId: null,
              startedAtSeq: event.seq,
              finishedAtSeq: null,
            },
          ],
        },
        acceptedEvent: event,
      };
    }

    case "tool_call.finished": {
      const idx = state.toolCalls.findIndex((t) => t.toolCallId === event.payload.tool_call_id);
      const updatedTool: ProjectedToolCall =
        idx >= 0
          ? {
              ...(state.toolCalls[idx] as ProjectedToolCall),
              status: event.payload.status,
              durationMs: event.payload.duration_ms,
              resultSummary: event.payload.result_summary,
              idempotencyKey: event.payload.idempotency_key ?? null,
              approvalId: event.payload.approval_id ?? null,
              finishedAtSeq: event.seq,
            }
          : {
              toolCallId: event.payload.tool_call_id,
              toolName: event.payload.tool_name,
              status: event.payload.status,
              redactedArgs: {},
              durationMs: event.payload.duration_ms,
              resultSummary: event.payload.result_summary,
              idempotencyKey: event.payload.idempotency_key ?? null,
              approvalId: event.payload.approval_id ?? null,
              startedAtSeq: event.seq,
              finishedAtSeq: event.seq,
            };

      const nextTools = [...state.toolCalls];
      if (idx >= 0) {
        nextTools[idx] = updatedTool;
      } else {
        nextTools.push(updatedTool);
      }
      return {
        nextState: {
          ...base,
          toolCalls: nextTools,
        },
        acceptedEvent: event,
      };
    }

    case "citation": {
      const key = citationKey(event.payload);
      const seen = state.citations.some((c) => citationKey(c) === key);
      return {
        nextState: {
          ...base,
          asOf: state.asOf ?? event.payload.asOf,
          snapshotTag: state.snapshotTag ?? event.payload.snapshot_tag ?? null,
          disclaimer: state.disclaimer ?? event.payload.disclaimer ?? null,
          citations: seen ? state.citations : [...state.citations, event.payload],
        },
        acceptedEvent: event,
      };
    }

    case "approval.requested": {
      const fallbackCitation = state.citations[state.citations.length - 1] ?? null;
      const linkedCitation = event.payload.citation ?? fallbackCitation;
      const exists = state.approvals.some((a) => a.approvalId === event.payload.approval_id);
      if (exists) {
        return { nextState: base, acceptedEvent: event };
      }
      const nextCitations =
        linkedCitation &&
        !state.citations.some((c) => citationKey(c) === citationKey(linkedCitation))
          ? [...state.citations, linkedCitation]
          : state.citations;
      return {
        nextState: {
          ...base,
          status: "awaiting_approval",
          a2aState: event.payload.a2a_state ?? "working",
          citations: nextCitations,
          approvals: [
            ...state.approvals,
            {
              approvalId: event.payload.approval_id,
              actionHash: event.payload.action_hash,
              toolName: event.payload.tool_name,
              preview: event.payload.preview,
              risk: event.payload.risk,
              expiresAt: event.payload.expires_at,
              citation: linkedCitation,
              a2aState: event.payload.a2a_state ?? "working",
              status: "pending",
              approverSub: null,
              decisionReason: null,
              receiptJti: null,
              requestedAtSeq: event.seq,
              decidedAtSeq: null,
            },
          ],
        },
        acceptedEvent: event,
      };
    }

    case "approval.decided": {
      const nextApprovals = state.approvals.map((a) =>
        a.approvalId === event.payload.approval_id
          ? {
              ...a,
              status: event.payload.decision,
              approverSub: event.payload.approver_sub,
              decisionReason: event.payload.reason,
              receiptJti: event.payload.receipt_jti ?? null,
              decidedAtSeq: event.seq,
            }
          : a,
      );
      const anyStillPending = nextApprovals.some((a) => a.status === "pending");
      return {
        nextState: {
          ...base,
          approvals: nextApprovals,
          status: anyStillPending
            ? "awaiting_approval"
            : event.payload.decision === "rejected"
              ? "rejected"
              : "running",
        },
        acceptedEvent: event,
      };
    }

    case "usage":
      return {
        nextState: {
          ...base,
          usage: event.payload,
        },
        acceptedEvent: event,
      };

    case "error":
      return {
        nextState: {
          ...base,
          error: {
            reasonCode: event.payload.reason_code,
            message: event.payload.message,
            retryable: event.payload.retryable,
          },
        },
        acceptedEvent: event,
      };

    case "run.finished":
      return {
        nextState: {
          ...base,
          status: event.payload.state,
          a2aState:
            event.payload.state === "cancelled"
              ? "canceled"
              : event.payload.state === "rejected"
                ? "rejected"
                : event.payload.state,
          terminalReasonCode: event.payload.reason_code ?? null,
          refused: Boolean(event.payload.refused),
          refusalCode: event.payload.refusal_code ?? null,
        },
        acceptedEvent: event,
      };
  }
}

export function reduceRunEvents(
  frames: Array<{ raw: unknown; sseEvent?: string }>,
): ProjectedRunState {
  let state = createInitialRunState();
  for (const f of frames) {
    const parsed = parseRunEventFrame(f.raw, f.sseEvent);
    state = applyParsedRunFrame(state, parsed).nextState;
  }
  return state;
}

export function eventToUiMessageChunks(
  event: RunEvent,
  options: { textStarted: boolean; activeToolCallId?: string | null },
): { chunks: ControlRoomUIMessageChunk[]; textStarted: boolean; activeToolCallId: string | null } {
  const chunks: ControlRoomUIMessageChunk[] = [
    {
      type: "data-run-event",
      data: event,
    },
  ];
  let textStarted = options.textStarted;
  let activeToolCallId = options.activeToolCallId ?? null;
  const textPartId = `text-${event.run_id}`;

  switch (event.type) {
    case "run.started":
      chunks.unshift({
        type: "start",
        messageId: event.run_id,
        messageMetadata: {
          runId: event.run_id,
          traceId: event.trace_id,
          lastSeq: event.seq,
          backend: event.payload.backend,
        },
      });
      break;

    case "text.delta":
      if (!textStarted) {
        chunks.push({ type: "text-start", id: textPartId });
        textStarted = true;
      }
      chunks.push({ type: "text-delta", id: textPartId, delta: event.payload.delta });
      break;

    case "tool_call.started":
      activeToolCallId = event.payload.tool_call_id;
      chunks.push({
        type: "tool-input-available",
        toolCallId: event.payload.tool_call_id,
        toolName: event.payload.tool_name,
        input: event.payload.redacted_args,
        dynamic: true,
      });
      break;

    case "tool_call.finished":
      if (activeToolCallId === event.payload.tool_call_id) {
        activeToolCallId = null;
      }
      if (event.payload.status === "completed") {
        chunks.push({
          type: "tool-output-available",
          toolCallId: event.payload.tool_call_id,
          output: {
            summary: event.payload.result_summary,
            duration_ms: event.payload.duration_ms,
            approval_id: event.payload.approval_id ?? null,
            idempotency_key: event.payload.idempotency_key ?? null,
          },
          dynamic: true,
        });
      } else {
        chunks.push({
          type: "tool-output-error",
          toolCallId: event.payload.tool_call_id,
          errorText: event.payload.result_summary,
          dynamic: true,
        });
      }
      break;

    case "approval.requested": {
      const boundToolCallId = activeToolCallId ?? `appr_tc_${event.payload.approval_id}`;
      if (!activeToolCallId) {
        activeToolCallId = boundToolCallId;
        chunks.push({
          type: "tool-input-available",
          toolCallId: boundToolCallId,
          toolName: event.payload.tool_name,
          input: event.payload.preview.fields,
          dynamic: true,
        });
      }
      chunks.push({
        type: "tool-approval-request",
        approvalId: event.payload.approval_id,
        toolCallId: boundToolCallId,
        approvalDescriptor: event.payload,
        reason: event.payload.preview.title,
      });
      break;
    }

    case "approval.decided":
      chunks.push({
        type: "tool-approval-response",
        approvalId: event.payload.approval_id,
        approved: event.payload.decision === "approved",
        reason: event.payload.reason,
      });
      break;

    case "citation":
      chunks.push({
        type: "source-document",
        sourceId: `${event.payload.doc_id}#${event.payload.clause_id}:${event.payload.span.start}-${event.payload.span.end}`,
        mediaType: "text/plain",
        title: `${event.payload.doc_id} (${event.payload.clause_id}, as of ${event.payload.asOf})`,
        filename: event.payload.link_url,
      });
      break;

    case "error":
      chunks.push({
        type: "error",
        errorText: `${event.payload.reason_code}: ${event.payload.message}`,
      });
      break;

    case "run.finished":
      if (textStarted) {
        chunks.push({ type: "text-end", id: textPartId });
        textStarted = false;
      }
      chunks.push({
        type: "finish",
        finishReason:
          event.payload.state === "completed"
            ? "stop"
            : event.payload.state === "cancelled"
              ? "other"
              : "error",
        messageMetadata: {
          runId: event.run_id,
          traceId: event.trace_id,
          lastSeq: event.seq,
        },
      });
      break;

    case "run.resumed":
    case "usage":
      chunks.push({
        type: "message-metadata",
        messageMetadata: {
          runId: event.run_id,
          traceId: event.trace_id,
          lastSeq: event.seq,
        },
      });
      break;
  }

  return { chunks, textStarted, activeToolCallId };
}

export function extractLatestRunStateFromMessages(
  messages: ControlRoomUIMessage[],
): ProjectedRunState {
  const frames: Array<{ raw: unknown }> = [];
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    for (const part of msg.parts) {
      if (part.type === "data-run-event") {
        frames.push({ raw: part.data });
      }
    }
  }
  return reduceRunEvents(frames);
}
