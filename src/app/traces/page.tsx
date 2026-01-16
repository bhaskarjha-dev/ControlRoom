"use client";

import { useCallback, useEffect, useState } from "react";
import { DeskHeader, type PrincipalSummary } from "@/components/DeskHeader";

interface C6Span {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  name: string;
  start_time: string;
  end_time: string;
  duration_ms: number;
  status: string;
  attributes: Record<string, string | number | boolean>;
}

interface TraceSummary {
  spanCount: number;
  totalInputTokens: number;
  totalCachedTokens: number;
  totalOutputTokens: number;
  totalCostInr: number;
  piiFieldsLeaked: number;
}

const STATIC_REPLAY_SPANS: C6Span[] = [
  {
    trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    span_id: "1122334455667788",
    parent_span_id: "4bf92f3577b34da6",
    name: "tool.search_circulars",
    start_time: "2026-11-20T10:00:00.180Z",
    end_time: "2026-11-20T10:00:00.520Z",
    duration_ms: 340,
    status: "OK",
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
      "app.tenant": "tenant_a",
      "app.run_id": "run_demo_appr_01",
      "app.tool.name": "search_circulars",
    },
  },
  {
    trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    span_id: "99aabbccddeeff00",
    parent_span_id: "4bf92f3577b34da6",
    name: "gen_ai.chat",
    start_time: "2026-11-20T10:00:04.000Z",
    end_time: "2026-11-20T10:00:04.850Z",
    duration_ms: 850,
    status: "OK",
    attributes: {
      "gen_ai.provider.name": "google",
      "gen_ai.operation.name": "chat",
      "gen_ai.request.model": "gemini-2.5-flash",
      "gen_ai.response.model": "gemini-2.5-flash",
      "gen_ai.usage.input_tokens": 1840,
      "gen_ai.usage.cached_tokens": 960,
      "gen_ai.usage.output_tokens": 310,
      "app.cost_usd": 0.000497,
      "app.cost_inr": 0.042,
      "app.tenant": "tenant_a",
      "app.run_id": "run_demo_appr_01",
    },
  },
];

export default function TracesPage() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const [principal, setPrincipal] = useState<PrincipalSummary | null>(null);
  const [spans, setSpans] = useState<C6Span[]>([]);
  const [summary, setSummary] = useState<TraceSummary>({
    spanCount: 0,
    totalInputTokens: 0,
    totalCachedTokens: 0,
    totalOutputTokens: 0,
    totalCostInr: 0,
    piiFieldsLeaked: 0,
  });

  const loadTraces = useCallback(async () => {
    if (isReplay) {
      setSpans(STATIC_REPLAY_SPANS);
      setSummary({
        spanCount: STATIC_REPLAY_SPANS.length,
        totalInputTokens: 1840,
        totalCachedTokens: 960,
        totalOutputTokens: 310,
        totalCostInr: 0.042,
        piiFieldsLeaked: 0,
      });
      return;
    }

    const authRes = await fetch("/api/auth/session", { cache: "no-store" });
    const authData = (await authRes.json()) as {
      authenticated: boolean;
      principal: PrincipalSummary | null;
    };
    setPrincipal(authData.principal);
    if (!authData.authenticated) return;

    const params =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const runId = params?.get("run_id");
    const url = runId ? `/api/traces?run_id=${encodeURIComponent(runId)}` : "/api/traces";
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { spans: C6Span[]; summary: TraceSummary };
      setSpans(data.spans);
      setSummary(data.summary);
    }
  }, [isReplay]);

  useEffect(() => {
    void loadTraces();
  }, [loadTraces]);

  const handleSwitchUser = async (userId: "user_a" | "user_b") => {
    await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    await loadTraces();
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <DeskHeader principal={principal} onSwitchUser={isReplay ? undefined : handleSwitchUser} />

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div>
          <h1 className="text-xl font-bold text-slate-950">
            Allowlisted C6 OpenTelemetry Trace Viewer
          </h1>
          <p className="text-xs text-slate-700">
            Reads tool calls, token counts, and list-price INR cost exclusively through ControlRoom
            C6 OTel mapping (`gen_ai.provider.name`, zero raw prompt or response PII).
          </p>
        </div>

        <section className="grid gap-3 sm:grid-cols-4" aria-label="Trace summary metrics">
          <div className="rounded-xl border border-slate-300 bg-white p-3">
            <div className="text-xs text-slate-600">Spans</div>
            <div className="mono mt-1 text-lg font-bold">{summary.spanCount}</div>
          </div>
          <div className="rounded-xl border border-slate-300 bg-white p-3">
            <div className="text-xs text-slate-600">Input / Cached / Output Tokens</div>
            <div className="mono mt-1 text-sm font-bold">
              {summary.totalInputTokens} / {summary.totalCachedTokens} / {summary.totalOutputTokens}
            </div>
          </div>
          <div className="rounded-xl border border-slate-300 bg-white p-3">
            <div className="text-xs text-slate-600">Total List-Price Cost (INR)</div>
            <div className="mono mt-1 text-lg font-bold">₹{summary.totalCostInr.toFixed(6)}</div>
          </div>
          <div className="rounded-xl border border-emerald-800 bg-emerald-50 p-3">
            <div className="text-xs text-emerald-900">PII Attributes Exposed</div>
            <div className="mono mt-1 text-lg font-bold text-emerald-950">
              {summary.piiFieldsLeaked}
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-300 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-950">Captured C6 Spans</h2>
          {spans.length === 0 ? (
            <p className="mt-2 text-xs text-slate-600">
              No spans captured for the current tenant yet. Run a prompt on the Console first.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {spans.map((s) => (
                <article
                  key={s.span_id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="mono font-bold text-slate-950">{s.name}</span>
                      <span className="mono rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-950">
                        {s.status}
                      </span>
                    </div>
                    <div className="mono text-slate-700">
                      trace: {s.trace_id} · {s.duration_ms} ms
                    </div>
                  </div>
                  <div className="mono mt-2 grid gap-1 text-[11px] text-slate-800 sm:grid-cols-2">
                    {Object.entries(s.attributes).map(([k, v]) => (
                      <div key={k}>
                        <span className="text-slate-600">{k}:</span>{" "}
                        <span className="font-semibold">{String(v)}</span>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
