"use client";

import { useCallback, useEffect, useState } from "react";
import { DeskHeader, type PrincipalSummary } from "@/components/DeskHeader";

interface MetricRow {
  name: string;
  value: number;
  ci_low: number | null;
  ci_high: number | null;
  ci_method: string | null;
  n: number;
}

interface SuiteResult {
  suite: string;
  suite_kind: string;
  timestamp: string;
  commit_sha: string;
  processed_feedback_ids?: string[];
  metrics: MetricRow[];
}

interface EvalsPayload {
  suites: Record<string, SuiteResult>;
  online: SuiteResult | null;
  candidatesCount: number;
  recentCandidates: Array<{
    id: string;
    input: { run_id: string; seq: number; trace_id: string };
    metadata: { failure_class: string; source: string; tags: string[] };
  }>;
  outsideReviewers: { status: string; note: string };
}

export default function EvalsPage() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const [principal, setPrincipal] = useState<PrincipalSummary | null>(null);
  const [data, setData] = useState<EvalsPayload | null>(null);

  const loadEvals = useCallback(async () => {
    if (isReplay) {
      setData({
        suites: {},
        online: null,
        candidatesCount: 0,
        recentCandidates: [],
        outsideReviewers: {
          status: "withheld",
          note: "External practitioner review metrics stay empty until live sessions are executed.",
        },
      });
      return;
    }

    const [authRes, evalRes] = await Promise.all([
      fetch("/api/auth/session", { cache: "no-store" }),
      fetch("/api/evals", { cache: "no-store" }),
    ]);
    const authJson = (await authRes.json()) as { principal: PrincipalSummary | null };
    setPrincipal(authJson.principal);
    if (evalRes.ok) {
      setData((await evalRes.json()) as EvalsPayload);
    }
  }, [isReplay]);

  useEffect(() => {
    void loadEvals();
  }, [loadEvals]);

  const handleSwitchUser = async (userId: "user_a" | "user_b") => {
    await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    await loadEvals();
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <DeskHeader principal={principal} onSwitchUser={isReplay ? undefined : handleSwitchUser} />

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div>
          <h1 className="text-xl font-bold text-slate-950">Holdout Evaluation Dashboard</h1>
          <p className="text-xs text-slate-700">
            Sub-minute C2 online feedback capture alongside CI verification suites.
          </p>
        </div>

        <section className="rounded-xl border border-amber-700 bg-amber-50 p-4">
          <h2 className="text-sm font-bold text-amber-950">
            Outside Practitioner Sessions (Layer 2)
          </h2>
          <p className="mt-1 text-xs text-amber-900">
            Status:{" "}
            <strong className="mono uppercase">
              {data?.outsideReviewers.status ?? "withheld"}
            </strong>
            : {data?.outsideReviewers.note ?? "Withheld until real external reviewer sessions run."}
          </p>
        </section>

        <section className="rounded-xl border border-slate-300 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-950">Online Holdout Suite (&lt; 60 s)</h2>
            <span className="mono text-xs text-slate-700">
              Processed Feedback IDs: {data?.online?.processed_feedback_ids?.length ?? 0}
            </span>
          </div>

          {data?.online ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.online.metrics.map((m) => (
                <div key={m.name} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="mono text-xs text-slate-700">{m.name}</div>
                  <div className="mono mt-1 text-lg font-bold text-slate-950">{m.value}</div>
                  <div className="mono text-[11px] text-slate-600">
                    n={m.n}
                    {m.ci_low !== null && m.ci_high !== null
                      ? ` · CI [${m.ci_low}, ${m.ci_high}]`
                      : ""}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-600">
              No online feedback scored yet. Submit feedback or an approval decision in Live mode.
            </p>
          )}
        </section>

        <section className="rounded-xl border border-slate-300 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-950">
            Recent C2 Candidate Cases ({data?.candidatesCount ?? 0})
          </h2>
          {data?.recentCandidates.length ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-700">
                    <th className="py-2 pr-3">Case ID</th>
                    <th className="py-2 pr-3">Run ID</th>
                    <th className="py-2 pr-3">Failure Class</th>
                    <th className="py-2 pr-3">Source</th>
                    <th className="py-2">Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentCandidates.map((c) => (
                    <tr key={c.id} className="border-b border-slate-100">
                      <td className="mono py-1.5 pr-3 font-semibold">{c.id}</td>
                      <td className="mono py-1.5 pr-3">{c.input.run_id}</td>
                      <td className="mono py-1.5 pr-3">{c.metadata.failure_class}</td>
                      <td className="mono py-1.5 pr-3">{c.metadata.source}</td>
                      <td className="mono py-1.5 text-slate-600">{c.metadata.tags.join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-2 text-xs text-slate-600">No online candidate cases generated yet.</p>
          )}
        </section>

        <section className="rounded-xl border border-slate-300 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-950">Suite Results Registry</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {Object.entries(data?.suites ?? {}).map(([name, suite]) => (
              <div
                key={name}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <div className="flex items-center justify-between font-bold">
                  <span className="mono uppercase">{name}</span>
                  <span className="mono text-slate-600">{suite.commit_sha}</span>
                </div>
                <ul className="mt-2 space-y-1">
                  {suite.metrics.map((m) => (
                    <li key={m.name} className="mono flex justify-between">
                      <span>{m.name}</span>
                      <span className="font-semibold">{m.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
