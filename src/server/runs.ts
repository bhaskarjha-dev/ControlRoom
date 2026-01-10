import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  appendAuditLog,
  createRunRecord,
  getRunEventsAfter,
  getRunRecord,
  persistRunEvent,
} from "../db/store";
import {
  buildW3cBaggage,
  buildW3cTraceparent,
  computeInrAndUsdCost,
  recordC6Span,
} from "../telemetry/otel";
import { parseRunEventFrame, type RunEvent } from "../translate/schema";
import { formatRunEventAsSse, IncrementalSseParser } from "../translate/sse";

export function getDutyboundUrl(): string {
  return (process.env.DUTYBOUND_URL ?? "http://127.0.0.1:8010").replace(/\/+$/, "");
}

export function getCiteRightUrl(): string {
  return (process.env.CITERIGHT_URL ?? "http://127.0.0.1:8010").replace(/\/+$/, "");
}

const runBus = new EventEmitter();
runBus.setMaxListeners(100);
const activePumps = new Set<string>();

function emitRunBus(runId: string, event: RunEvent): void {
  runBus.emit(`run:${runId}`, event);
}

function recordTelemetryForEvent(event: RunEvent, tenantId: string): void {
  if (event.type === "tool_call.finished") {
    recordC6Span({
      trace_id: event.trace_id,
      span_id: randomBytes(8).toString("hex"),
      parent_span_id: event.trace_id.slice(0, 16),
      name: `tool.${event.payload.tool_name}`,
      start_time: event.timestamp,
      end_time: event.timestamp,
      duration_ms: event.payload.duration_ms,
      status: event.payload.status === "completed" ? "OK" : "ERROR",
      attributes: {
        "gen_ai.provider.name": "dutybound",
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.request.model": "tool-runtime",
        "gen_ai.response.model": "tool-runtime",
        "gen_ai.usage.input_tokens": 0,
        "gen_ai.usage.cached_tokens": 0,
        "gen_ai.usage.output_tokens": 0,
        "app.cost_usd": 0,
        "app.cost_inr": 0,
        "app.tenant": tenantId,
        "app.run_id": event.run_id,
        "app.tool.name": event.payload.tool_name,
        "app.tool.status": event.payload.status,
      },
    });
  } else if (event.type === "usage") {
    const primaryCall = event.payload.calls?.[0];
    const alias = primaryCall?.alias ?? "chat-default";
    const cost = computeInrAndUsdCost(
      alias,
      event.payload.input_tokens,
      event.payload.cached_tokens,
      event.payload.output_tokens,
    );
    recordC6Span({
      trace_id: event.trace_id,
      span_id: randomBytes(8).toString("hex"),
      parent_span_id: event.trace_id.slice(0, 16),
      name: "gen_ai.chat",
      start_time: event.timestamp,
      end_time: event.timestamp,
      duration_ms: event.payload.latency_ms,
      status: "OK",
      attributes: {
        "gen_ai.provider.name": cost.provider,
        "gen_ai.operation.name": primaryCall?.operation ?? "chat",
        "gen_ai.request.model": primaryCall?.resolved_model ?? cost.resolvedModel,
        "gen_ai.response.model": primaryCall?.resolved_model ?? cost.resolvedModel,
        "gen_ai.usage.input_tokens": event.payload.input_tokens,
        "gen_ai.usage.cached_tokens": event.payload.cached_tokens,
        "gen_ai.usage.output_tokens": event.payload.output_tokens,
        "app.cost_usd": cost.costUsd,
        "app.cost_inr": event.payload.cost_inr || cost.costInr,
        "app.tenant": tenantId,
        "app.run_id": event.run_id,
      },
    });
  }
}

export async function startDutyboundRunAndPump(params: {
  query: string;
  scenario?: string;
  sessionId: string | null;
  principalSub: string;
  tenantId: string;
  dutyboundToken: string;
}): Promise<{ runId: string; traceId: string }> {
  const traceId = randomBytes(16).toString("hex");
  const resp = await fetch(`${getDutyboundUrl()}/v1/runs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.dutyboundToken}`,
      traceparent: buildW3cTraceparent(traceId),
      baggage: buildW3cBaggage({ runId: "pending", tenantId: params.tenantId }),
    },
    body: JSON.stringify({
      query: params.query,
      scenario: params.scenario,
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Dutybound POST /v1/runs failed (${resp.status}): ${errText}`);
  }
  const created = (await resp.json()) as {
    run_id: string;
    state: string;
    trace_id: string;
  };

  await createRunRecord({
    runId: created.run_id,
    sessionId: params.sessionId,
    traceId: created.trace_id,
    tenantId: params.tenantId,
    principalSub: params.principalSub,
    backend: "dutybound",
    query: params.query,
    state: created.state,
  });

  await appendAuditLog({
    eventKind: "run.created",
    actorSub: params.principalSub,
    tenantId: params.tenantId,
    runId: created.run_id,
    traceId: created.trace_id,
    metadata: { backend: "dutybound" },
  });

  ensureBackgroundPump(created.run_id, created.trace_id, params.tenantId, params.dutyboundToken);
  return { runId: created.run_id, traceId: created.trace_id };
}

export function ensureBackgroundPump(
  runId: string,
  traceId: string,
  tenantId: string,
  dutyboundToken: string,
): void {
  if (activePumps.has(runId)) return;
  activePumps.add(runId);

  void (async () => {
    try {
      const existing = await getRunRecord(runId);
      const after = existing?.last_seq ?? 0;
      const upstream = await fetch(`${getDutyboundUrl()}/v1/runs/${runId}/events?after=${after}`, {
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${dutyboundToken}`,
          traceparent: buildW3cTraceparent(traceId),
          baggage: buildW3cBaggage({ runId, tenantId }),
        },
      });
      if (!upstream.ok || !upstream.body) {
        return;
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      const parser = new IncrementalSseParser();

      const processFrames = async (frames: Array<{ event?: string; data: string }>) => {
        for (const frame of frames) {
          if (!frame.data || frame.data === "[DONE]") continue;
          const rawJson: unknown = JSON.parse(frame.data);
          const parsed = parseRunEventFrame(rawJson, frame.event);
          if (parsed.kind !== "event") continue;
          await persistRunEvent(parsed.event);
          recordTelemetryForEvent(parsed.event, tenantId);
          emitRunBus(runId, parsed.event);
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        await processFrames(parser.feed(text));
      }
      const rem = decoder.decode();
      if (rem) await processFrames(parser.feed(rem));
      await processFrames(parser.finish());
    } catch (err) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "background_run_pump_error",
          run_id: runId,
          trace_id: traceId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      activePumps.delete(runId);
    }
  })();
}

export function createRunSseStream(params: {
  runId: string;
  afterSeq: number;
  signal?: AbortSignal;
  emitResumeEvent?: boolean;
}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastSentSeq = params.afterSeq;
      let closed = false;

      const sendEvent = (evt: RunEvent) => {
        if (closed || evt.seq <= lastSentSeq) return;
        lastSentSeq = evt.seq;
        controller.enqueue(encoder.encode(formatRunEventAsSse(evt)));
        if (evt.type === "run.finished") {
          cleanup();
        }
      };

      const onBusEvent = (evt: RunEvent) => {
        sendEvent(evt);
      };

      const onAbort = () => {
        cleanup();
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        runBus.off(`run:${params.runId}`, onBusEvent);
        params.signal?.removeEventListener("abort", onAbort);
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      runBus.on(`run:${params.runId}`, onBusEvent);
      params.signal?.addEventListener("abort", onAbort);

      try {
        const existing = await getRunEventsAfter(params.runId, params.afterSeq);
        const runRow = await getRunRecord(params.runId);
        if (params.emitResumeEvent && params.afterSeq > 0 && runRow) {
          const syntheticResume: RunEvent = {
            run_id: params.runId,
            seq: params.afterSeq + 1,
            timestamp: new Date().toISOString(),
            trace_id: runRow.trace_id,
            type: "run.resumed",
            payload: {
              from_seq: params.afterSeq,
              reason: "server_resident_reattach",
            },
          };
          // Only enqueue synthetic resume marker when no persisted event already occupies seq = afterSeq + 1.
          if (!existing.some((e) => e.seq === syntheticResume.seq)) {
            controller.enqueue(encoder.encode(formatRunEventAsSse(syntheticResume)));
            lastSentSeq = syntheticResume.seq;
          }
        }
        for (const evt of existing) {
          sendEvent(evt);
        }
        if (
          runRow &&
          ["completed", "cancelled", "failed", "rejected"].includes(runRow.state) &&
          existing.every((e) => e.type !== "run.finished")
        ) {
          cleanup();
        }
      } catch (err) {
        if (!closed) {
          controller.error(err);
        }
        cleanup();
      }
    },
  });
}

export async function streamCiteRightRun(params: {
  query: string;
  asOf?: string;
  sessionId: string | null;
  principalSub: string;
  tenantId: string;
  citerightToken: string;
  signal: AbortSignal;
}): Promise<{ runId: string; traceId: string; stream: ReadableStream<Uint8Array> }> {
  const traceId = randomBytes(16).toString("hex");
  const upstream = await fetch(`${getCiteRightUrl()}/v1/answer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${params.citerightToken}`,
      traceparent: buildW3cTraceparent(traceId),
      baggage: buildW3cBaggage({ runId: "citeright", tenantId: params.tenantId }),
    },
    body: JSON.stringify({
      query: params.query,
      as_of: params.asOf,
      stream: true,
    }),
    signal: params.signal,
  });

  if (!upstream.ok || !upstream.body) {
    const bodyText = await upstream.text();
    throw new Error(`CiteRight /v1/answer failed (${upstream.status}): ${bodyText}`);
  }

  let runId = `cr_${randomBytes(6).toString("hex")}`;
  let createdInDb = false;
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const parser = new IncrementalSseParser();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const handleFrames = async (frames: Array<{ event?: string; data: string }>) => {
        for (const frame of frames) {
          if (!frame.data || frame.data === "[DONE]") continue;
          const raw: unknown = JSON.parse(frame.data);
          const parsed = parseRunEventFrame(raw, frame.event);
          if (parsed.kind !== "event") continue;
          const evt = parsed.event;
          runId = evt.run_id;
          if (!createdInDb) {
            createdInDb = true;
            await createRunRecord({
              runId: evt.run_id,
              sessionId: params.sessionId,
              traceId: evt.trace_id,
              tenantId: params.tenantId,
              principalSub: params.principalSub,
              backend: "citeright",
              query: params.query,
              state: "running",
            });
          }
          await persistRunEvent(evt);
          recordTelemetryForEvent(evt, params.tenantId);
          controller.enqueue(encoder.encode(formatRunEventAsSse(evt)));
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          await handleFrames(parser.feed(decoder.decode(value, { stream: true })));
        }
        const rem = decoder.decode();
        if (rem) await handleFrames(parser.feed(rem));
        await handleFrames(parser.finish());
        controller.close();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          controller.close();
          return;
        }
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
  });

  return { runId, traceId, stream };
}
