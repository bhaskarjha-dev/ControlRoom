import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import YAML from "yaml";

export interface C6SpanRecord {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name: string;
  start_time: string;
  end_time: string;
  duration_ms: number;
  status: "OK" | "ERROR";
  attributes: {
    "gen_ai.provider.name": string;
    "gen_ai.operation.name": string;
    "gen_ai.request.model": string;
    "gen_ai.response.model": string;
    "gen_ai.usage.input_tokens": number;
    "gen_ai.usage.cached_tokens": number;
    "gen_ai.usage.output_tokens": number;
    "app.cost_usd": number;
    "app.cost_inr": number;
    "app.tenant": string;
    "app.run_id": string;
    "app.eval.case_id"?: string;
    "app.tool.name"?: string;
    "app.tool.status"?: string;
    "app.feedback.rating"?: string;
    "app.feedback.reason_code"?: string;
    "app.ux.ttft_ms"?: number;
    "app.ux.stop_latency_ms"?: number;
  };
}

const DISALLOWED_PII_KEYS = new Set([
  "prompt",
  "completion",
  "response",
  "messages",
  "input_text",
  "output_text",
  "quote",
  "authorization",
  "cookie",
  "token",
]);

interface PricesConfig {
  usd_to_inr: number;
  aliases: Record<
    string,
    {
      provider: string;
      resolved_model: string;
      input_per_1m_usd: number;
      cached_per_1m_usd: number;
      output_per_1m_usd: number;
    }
  >;
}

let cachedPrices: PricesConfig | null = null;

export function loadPricesConfig(): PricesConfig {
  if (cachedPrices) return cachedPrices;
  const path = resolve(process.cwd(), "contracts", "prices.yaml");
  const parsed = YAML.parse(readFileSync(path, "utf8")) as PricesConfig;
  cachedPrices = parsed;
  return parsed;
}

export function computeInrAndUsdCost(
  alias: string,
  inputTokens: number,
  cachedTokens: number,
  outputTokens: number,
): { costUsd: number; costInr: number; provider: string; resolvedModel: string } {
  const prices = loadPricesConfig();
  const entry = prices.aliases[alias] ?? prices.aliases["chat-default"];
  const inRate = entry?.input_per_1m_usd ?? 0.15;
  const cacheRate = entry?.cached_per_1m_usd ?? 0.0375;
  const outRate = entry?.output_per_1m_usd ?? 0.6;
  const uncached = Math.max(0, inputTokens - cachedTokens);
  const costUsd = Number(
    (
      (uncached / 1_000_000) * inRate +
      (cachedTokens / 1_000_000) * cacheRate +
      (outputTokens / 1_000_000) * outRate
    ).toFixed(6),
  );
  const costInr = Number((costUsd * (prices.usd_to_inr || 84.5)).toFixed(6));
  return {
    costUsd,
    costInr,
    provider: entry?.provider ?? "google",
    resolvedModel: entry?.resolved_model ?? "gemini-2.5-flash",
  };
}

export function buildW3cTraceparent(traceId: string, spanId?: string): string {
  const cleanTrace = /^[0-9a-f]{32}$/.test(traceId) ? traceId : "4bf92f3577b34da6a3ce929d0e0e4736";
  const cleanSpan = spanId && /^[0-9a-f]{16}$/.test(spanId) ? spanId : cleanTrace.slice(0, 16);
  return `00-${cleanTrace}-${cleanSpan}-01`;
}

export function buildW3cBaggage(fields: {
  runId: string;
  tenantId: string;
  evalCaseId?: string | null;
}): string {
  const pairs = [
    `app.run_id=${encodeURIComponent(fields.runId)}`,
    `app.tenant=${encodeURIComponent(fields.tenantId)}`,
  ];
  if (fields.evalCaseId) {
    pairs.push(`app.eval.case_id=${encodeURIComponent(fields.evalCaseId)}`);
  }
  return pairs.join(",");
}

export function scrubTraceAttributes<T extends Record<string, unknown>>(
  attrs: T,
): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) {
    const lower = k.toLowerCase();
    if (DISALLOWED_PII_KEYS.has(lower) || lower.includes("prompt") || lower.includes("message")) {
      continue;
    }
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      clean[k] = v;
    }
  }
  return clean;
}

function getTraceFilePath(): string {
  const dataDir = process.env.CONTROLROOM_DATA_DIR ?? resolve(process.cwd(), "var");
  const tracesDir = join(dataDir, "traces");
  mkdirSync(tracesDir, { recursive: true });
  return join(tracesDir, "spans.jsonl");
}

export function recordC6Span(span: C6SpanRecord): void {
  const sanitizedAttrs = scrubTraceAttributes(
    span.attributes as unknown as Record<string, unknown>,
  ) as C6SpanRecord["attributes"];
  const record: C6SpanRecord = {
    ...span,
    attributes: sanitizedAttrs,
  };
  appendFileSync(getTraceFilePath(), `${JSON.stringify(record)}\n`, "utf8");

  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (otlpEndpoint) {
    void fetch(`${otlpEndpoint.replace(/\/+$/, "")}/v1/traces`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    traceId: record.trace_id,
                    spanId: record.span_id,
                    name: record.name,
                    attributes: Object.entries(record.attributes).map(([key, val]) => ({
                      key,
                      value:
                        typeof val === "number"
                          ? { doubleValue: val }
                          : { stringValue: String(val) },
                    })),
                  },
                ],
              },
            ],
          },
        ],
      }),
    }).catch(() => {});
  }
}

export function readAllowlistedC6Traces(filter?: {
  runId?: string;
  tenantId?: string;
}): C6SpanRecord[] {
  const filePath = getTraceFilePath();
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8");
  const spans: C6SpanRecord[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const item = JSON.parse(trimmed) as C6SpanRecord;
    const sanitized = scrubTraceAttributes(
      item.attributes as unknown as Record<string, unknown>,
    ) as C6SpanRecord["attributes"];
    if (filter?.runId && sanitized["app.run_id"] !== filter.runId) continue;
    if (filter?.tenantId && sanitized["app.tenant"] !== filter.tenantId) continue;
    spans.push({ ...item, attributes: sanitized });
  }
  return spans;
}
