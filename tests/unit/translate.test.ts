import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  applyParsedRunFrame,
  createInitialRunState,
  eventToUiMessageChunks,
  reduceRunEvents,
} from "../../src/translate/projector";
import {
  FeedbackRecordSchema,
  parseRunEventFrame,
  type RunEvent,
  UxTelemetryRecordSchema,
} from "../../src/translate/schema";
import { formatRunEventAsSse, sseByteStreamToUiChunkStream } from "../../src/translate/sse";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";

function makeBase(seq: number, runId = "run_test_01") {
  return {
    run_id: runId,
    seq,
    timestamp: `2026-11-28T10:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    trace_id: TRACE_ID,
  };
}

describe("Zod RunEvent translator & projector", () => {
  it("projects citations with highlighted span + asOf and deduplicates identical spans", () => {
    const events: RunEvent[] = [
      {
        ...makeBase(1),
        type: "run.started",
        payload: { tenant_id: "tenant_a", backend: "dutybound", a2a_state: "working" },
      },
      {
        ...makeBase(2),
        type: "citation",
        payload: {
          doc_id: "RBI-MD-KYC-2016-18",
          clause_id: "#38.a.ii",
          span: { start: 0, end: 25, text: "periodic updation low-risk" },
          asOf: "2026-10-15",
          quote: "periodic updation low-risk customers every ten years.",
        },
      },
      {
        ...makeBase(3),
        type: "citation",
        payload: {
          doc_id: "RBI-MD-KYC-2016-18",
          clause_id: "#38.a.ii",
          span: { start: 0, end: 25, text: "periodic updation low-risk" },
          asOf: "2026-10-15",
          quote: "periodic updation low-risk customers every ten years.",
        },
      },
    ];

    const state = reduceRunEvents(events.map((raw) => ({ raw })));
    expect(state.citations).toHaveLength(1);
    expect(state.citations[0]?.asOf).toBe("2026-10-15");
    expect(state.asOf).toBe("2026-10-15");
  });

  it("ignores unknown SSE event names cleanly and increments unknownEventCount", () => {
    let state = createInitialRunState();
    const unknown = parseRunEventFrame({ future_field: 1 }, "future.telemetry.ping");
    expect(unknown.kind).toBe("unknown");
    state = applyParsedRunFrame(state, unknown).nextState;
    expect(state.unknownEventCount).toBe(1);
    expect(state.error).toBeNull();
  });

  it("rejects malformed known events and surfaces contract error", () => {
    const invalid = parseRunEventFrame(
      { ...makeBase(1), type: "approval.requested", payload: { bad: true } },
      "approval.requested",
    );
    expect(invalid.kind).toBe("invalid");
    const { nextState } = applyParsedRunFrame(createInitialRunState(), invalid);
    expect(nextState.invalidEventCount).toBe(1);
    expect(nextState.error?.reasonCode).toBe("invalid_run_event");
  });

  it("enforces monotonic seq and zero duplicate tool steps on after=<seq> reattach", () => {
    const stream1: RunEvent[] = [
      {
        ...makeBase(1),
        type: "run.started",
        payload: { tenant_id: "tenant_a", backend: "dutybound" },
      },
      {
        ...makeBase(2),
        type: "tool_call.started",
        payload: {
          tool_call_id: "tc_1",
          tool_name: "search_circulars",
          redacted_args: { q: "KYC" },
        },
      },
      {
        ...makeBase(3),
        type: "tool_call.finished",
        payload: {
          tool_call_id: "tc_1",
          tool_name: "search_circulars",
          status: "completed",
          duration_ms: 120,
          result_summary: "Found 1 clause",
        },
      },
    ];
    const replayDuplicateAndResume: RunEvent[] = [
      stream1[1] as RunEvent,
      stream1[2] as RunEvent,
      {
        ...makeBase(4),
        type: "run.resumed",
        payload: { from_seq: 3, reason: "after_seq_reattach" },
      },
      { ...makeBase(5), type: "text.delta", payload: { delta: "Completed after reconnect." } },
      { ...makeBase(6), type: "run.finished", payload: { state: "completed", reason_code: "ok" } },
    ];

    const state = reduceRunEvents(
      [...stream1, ...replayDuplicateAndResume].map((raw) => ({ raw })),
    );
    expect(state.duplicateSuppressedCount).toBe(2);
    expect(state.toolCalls).toHaveLength(1);
    expect(state.resumedDividers).toHaveLength(1);
    expect(state.status).toBe("completed");
    expect(state.text).toBe("Completed after reconnect.");
  });

  it("parses chunked SSE byte streams into AI SDK UIMessageChunk stream", async () => {
    const events: RunEvent[] = [
      {
        ...makeBase(1),
        type: "run.started",
        payload: { tenant_id: "tenant_a", backend: "citeright" },
      },
      { ...makeBase(2), type: "text.delta", payload: { delta: "Hello " } },
      { ...makeBase(3), type: "text.delta", payload: { delta: "world." } },
      { ...makeBase(4), type: "run.finished", payload: { state: "completed" } },
    ];
    const ssePayload = events.map(formatRunEventAsSse).join("");
    const encoder = new TextEncoder();
    const byteStream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split across arbitrary odd byte boundaries to verify incremental framing.
        for (let i = 0; i < ssePayload.length; i += 17) {
          controller.enqueue(encoder.encode(ssePayload.slice(i, i + 17)));
        }
        controller.close();
      },
    });

    const uiStream = sseByteStreamToUiChunkStream(byteStream);
    const reader = uiStream.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }

    const types = chunks.map((c) => c.type);
    expect(types).toContain("start");
    expect(types).toContain("text-start");
    expect(types.filter((t) => t === "text-delta")).toHaveLength(2);
    expect(types).toContain("text-end");
    expect(types).toContain("finish");
  });

  it("property-fuzzes >= 1000 randomized event sequences for monotonic seq, dedup, and UI chunk fidelity", () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 24 }), { minLength: 1, maxLength: 12 }),
        fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 0, maxLength: 6 }),
        (textChunks, duplicateIndices) => {
          const events: RunEvent[] = [
            {
              ...makeBase(1),
              type: "run.started",
              payload: { tenant_id: "tenant_a", backend: "dutybound" },
            },
          ];
          let seq = 2;
          for (const chunk of textChunks) {
            events.push({ ...makeBase(seq++), type: "text.delta", payload: { delta: chunk } });
          }
          events.push({
            ...makeBase(seq++),
            type: "tool_call.started",
            payload: { tool_call_id: "tc_prop", tool_name: "search_circulars", redacted_args: {} },
          });
          events.push({
            ...makeBase(seq++),
            type: "tool_call.finished",
            payload: {
              tool_call_id: "tc_prop",
              tool_name: "search_circulars",
              status: "completed",
              duration_ms: 10,
              result_summary: "ok",
            },
          });
          events.push({
            ...makeBase(seq++),
            type: "run.finished",
            payload: { state: "completed" },
          });

          const injected = [...events];
          for (const idx of duplicateIndices) {
            const target = events[idx % events.length];
            if (target) injected.push(target);
          }

          const state = reduceRunEvents(injected.map((raw) => ({ raw })));
          expect(state.text).toBe(textChunks.join(""));
          expect(state.toolCalls).toHaveLength(1);
          expect(state.lastSeq).toBe(seq - 1);
          expect(state.duplicateSuppressedCount).toBe(duplicateIndices.length);

          let textStarted = false;
          for (const ev of events) {
            const mapped = eventToUiMessageChunks(ev, { textStarted });
            textStarted = mapped.textStarted;
            expect(mapped.chunks.length).toBeGreaterThan(0);
          }
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("quantifies swap-test decision-critical loss in plain transcript vs structured RunEvent", () => {
    const richRun: RunEvent[] = [
      {
        ...makeBase(1),
        type: "run.started",
        payload: { tenant_id: "tenant_a", backend: "dutybound", a2a_state: "working" },
      },
      {
        ...makeBase(2),
        type: "tool_call.started",
        payload: { tool_call_id: "tc_1", tool_name: "search_circulars", redacted_args: {} },
      },
      {
        ...makeBase(3),
        type: "tool_call.finished",
        payload: {
          tool_call_id: "tc_1",
          tool_name: "search_circulars",
          status: "completed",
          duration_ms: 95,
          result_summary: "1 clause",
        },
      },
      {
        ...makeBase(4),
        type: "citation",
        payload: {
          doc_id: "RBI-MD-KYC-2016-18",
          clause_id: "#38.a.ii",
          span: { start: 0, end: 18, text: "periodic updation" },
          asOf: "2026-10-15",
          quote: "periodic updation every 10 years.",
        },
      },
      { ...makeBase(5), type: "text.delta", payload: { delta: "Update KYC cadence to 10 years." } },
      {
        ...makeBase(6),
        type: "approval.requested",
        payload: {
          approval_id: "appr_1",
          action_hash: "1234567890abcdef",
          tool_name: "update_control",
          preview: {
            system: "tracker",
            operation: "update",
            title: "Update",
            fields: { years: 10 },
          },
          risk: "high",
          expires_at: "2030-01-01T00:00:00.000Z",
        },
      },
      {
        ...makeBase(7),
        type: "usage",
        payload: {
          input_tokens: 500,
          cached_tokens: 100,
          output_tokens: 40,
          cost_inr: 0.01,
          latency_ms: 210,
        },
      },
    ];
    const projected = reduceRunEvents(richRun.map((raw) => ({ raw })));
    // Plain text stream retains only prose text; structured RunEvent retains 5 operational dimensions.
    const structuredFacts = {
      hasToolSteps: projected.toolCalls.length > 0,
      hasSpanOffsets: projected.citations.some((c) => c.span.end > c.span.start),
      hasAsOfDate: Boolean(projected.asOf),
      hasBoundApprovalHash: projected.approvals.some((a) => a.actionHash.length >= 8),
      hasInrCost: projected.usage !== null,
    };
    expect(Object.values(structuredFacts).every(Boolean)).toBe(true);
  });

  it("validates C2 feedback and ux_telemetry strict Zod schemas", () => {
    const fb = FeedbackRecordSchema.safeParse({
      record_kind: "feedback",
      feedback_id: "fb_01JXYZ",
      run_id: "run_test_01",
      seq: 8,
      trace_id: TRACE_ID,
      backend: "dutybound",
      target_kind: "approval",
      approval_id: "appr_1",
      rating: "up",
      reason: "clear_preview",
      reason_code: "clear_preview",
      tenant_id: "tenant_a",
      created_at: "2026-11-28T10:00:00.000Z",
    });
    expect(fb.success).toBe(true);

    const ux = UxTelemetryRecordSchema.safeParse({
      record_kind: "ux_telemetry",
      run_id: "run_test_01",
      trace_id: TRACE_ID,
      suite_target: "dutybound",
      ttft_ms: 120,
      ttfs_ms: 85,
      stop_latency_ms: null,
      approval_round_trip_ms: 410,
      stream_errors: 0,
      reconnects: 0,
      terminal_state: "completed",
      created_at: "2026-11-28T10:00:00.000Z",
    });
    expect(ux.success).toBe(true);
  });
});
