"use client";

import { useChat } from "@ai-sdk/react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Mic,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  Square,
  ThumbsDown,
  ThumbsUp,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { LiveChatTransport } from "@/client/live-transport";
import { REPLAY_CATALOG, ReplayChatTransport } from "@/replay/transport";
import {
  type ControlRoomUIMessage,
  extractLatestRunStateFromMessages,
  type ProjectedRunState,
  reduceRunEvents,
} from "@/translate/projector";
import { sseByteStreamToUiChunkStream } from "@/translate/sse";
import { ApprovalCard } from "./ApprovalCard";
import { CitationHighlight } from "./CitationHighlight";
import { DeskHeader, type PrincipalSummary } from "./DeskHeader";
import { VoicePanel } from "./VoicePanel";

interface SessionSummary {
  id: string;
  title: string;
  backend: "dutybound" | "citeright";
  active_run_id: string | null;
}

interface RunListItem {
  run_id: string;
  query: string;
  state: string;
  backend: "dutybound" | "citeright";
  last_seq: number;
}

const REASON_CODES = [
  "accurate_citation",
  "clear_preview",
  "wrong_conclusion",
  "unsupported_citation",
  "wrong_span",
  "source_out_of_date",
  "wrong_owner",
  "latency_too_slow",
  "bad_tool_call",
  "wrong_refusal",
  "other",
] as const;

export function ConsoleDesk() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";

  const [principal, setPrincipal] = useState<PrincipalSummary | null>(null);
  const [switchingUser, setSwitchingUser] = useState(false);
  const [backend, setBackend] = useState<"dutybound" | "citeright">("dutybound");
  const [scenario, setScenario] = useState<string>("");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [reattachedState, setReattachedState] = useState<ProjectedRunState | null>(null);
  const [prompt, setPrompt] = useState(
    "Assess RBI KYC periodic updation impact for tenant_a and propose remediation ticket.",
  );
  const [selectedCitationIdx, setSelectedCitationIdx] = useState<number>(0);
  const [reasonCode, setReasonCode] = useState<string>("accurate_citation");
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [showVoiceDrawer, setShowVoiceDrawer] = useState(false);
  const [selectedRecording, setSelectedRecording] = useState(
    REPLAY_CATALOG[0]?.id ?? "dutybound-approval",
  );
  const [replayBranch, setReplayBranch] = useState<"approved" | "rejected" | undefined>(undefined);
  const [replayAtSeq, setReplayAtSeq] = useState<number | undefined>(undefined);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const announcedLenRef = useRef(0);
  const streamStartAtRef = useRef<number | null>(null);
  const ttftMsRef = useRef<number | null>(null);

  const lastSeqRef = useRef(0);
  const activeRunIdRef = useRef<string | null>(null);
  activeRunIdRef.current = activeRunId;

  const liveTransportRef = useRef<LiveChatTransport | null>(null);
  const replayTransportRef = useRef<ReplayChatTransport | null>(null);

  if (!liveTransportRef.current) {
    liveTransportRef.current = new LiveChatTransport({
      backend,
      sessionId: activeSessionId,
      scenario: scenario || undefined,
      getLastSeq: () => lastSeqRef.current,
      getRunId: () => activeRunIdRef.current,
      onRunStarted: (rid) => {
        setActiveRunId(rid);
        if (typeof window !== "undefined") {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set("run_id", rid);
          window.history.replaceState({}, "", nextUrl.toString());
        }
      },
    });
  }
  if (!replayTransportRef.current) {
    replayTransportRef.current = new ReplayChatTransport({
      recordingId: selectedRecording,
      atSeq: replayAtSeq,
      branch: replayBranch,
      cadenceMs: 20,
    });
  }

  liveTransportRef.current.updateOptions({
    backend,
    sessionId: activeSessionId,
    scenario: scenario || undefined,
  });
  replayTransportRef.current.updateConfig({
    recordingId: selectedRecording,
    atSeq: replayAtSeq,
    branch: replayBranch,
  });

  const { messages, status, error, sendMessage, setMessages } = useChat<ControlRoomUIMessage>({
    id: isReplay ? `replay-${selectedRecording}` : "controlroom-live",
    transport: isReplay ? replayTransportRef.current : liveTransportRef.current,
  });

  const chatProjected = useMemo(() => extractLatestRunStateFromMessages(messages), [messages]);
  const projected: ProjectedRunState = useMemo(() => {
    if (reattachedState && reattachedState.lastSeq >= chatProjected.lastSeq) {
      return reattachedState;
    }
    return chatProjected;
  }, [reattachedState, chatProjected]);

  lastSeqRef.current = projected.lastSeq;

  // Sentence-batched accessible announcement for screen readers.
  useEffect(() => {
    const txt = projected.text;
    if (txt.length <= announcedLenRef.current) return;
    const unannounced = txt.slice(announcedLenRef.current);
    const match = unannounced.match(/[\s\S]*?[.!?](\s|$)/);
    if (match) {
      setLiveAnnouncement(match[0].trim());
      announcedLenRef.current += match[0].length;
    }
  }, [projected.text]);

  useEffect(() => {
    if (
      streamStartAtRef.current !== null &&
      ttftMsRef.current === null &&
      projected.text.length > 0
    ) {
      ttftMsRef.current = Math.round(performance.now() - streamStartAtRef.current);
    }
  }, [projected.text]);

  const loadWorkspaceData = useCallback(async () => {
    if (isReplay) return;
    const authRes = await fetch("/api/auth/session", { cache: "no-store" });
    const authData = (await authRes.json()) as {
      authenticated: boolean;
      principal: PrincipalSummary | null;
    };
    setPrincipal(authData.principal);
    if (!authData.authenticated) {
      setSessions([]);
      setRuns([]);
      return;
    }

    const [sessRes, runsRes] = await Promise.all([
      fetch("/api/sessions", { cache: "no-store" }),
      fetch("/api/runs", { cache: "no-store" }),
    ]);
    if (sessRes.ok) {
      const sData = (await sessRes.json()) as { sessions: SessionSummary[] };
      setSessions(sData.sessions);
      setActiveSessionId((prev) => prev ?? sData.sessions[0]?.id ?? null);
    }
    if (runsRes.ok) {
      const rData = (await runsRes.json()) as { runs: RunListItem[] };
      setRuns(rData.runs);
    }
  }, [isReplay]);

  const reattachToRun = useCallback(
    async (runId: string) => {
      if (isReplay) return;
      const snapRes = await fetch(`/api/runs?run_id=${encodeURIComponent(runId)}`, {
        cache: "no-store",
      });
      if (!snapRes.ok) return;
      const snap = (await snapRes.json()) as {
        run: { run_id: string; state: string; backend: "dutybound" | "citeright" };
        events: unknown[];
      };
      setActiveRunId(snap.run.run_id);
      setBackend(snap.run.backend);

      const frames = snap.events.map((raw) => ({ raw }));
      let currentState = reduceRunEvents(frames);
      setReattachedState(currentState);

      if (!["completed", "cancelled", "failed", "rejected"].includes(snap.run.state)) {
        const sseRes = await fetch(
          `/api/runs/${encodeURIComponent(runId)}/events?after=${currentState.lastSeq}`,
          {
            headers: {
              Accept: "text/event-stream",
              "Last-Event-ID": String(currentState.lastSeq),
            },
          },
        );
        if (sseRes.ok && sseRes.body) {
          const uiStream = sseByteStreamToUiChunkStream(sseRes.body, {
            initialLastSeq: currentState.lastSeq,
            onEvent: (parsed) => {
              if (parsed.kind === "event") {
                frames.push({ raw: parsed.event });
                currentState = reduceRunEvents(frames);
                setReattachedState({ ...currentState });
              }
            },
          });
          const reader = uiStream.getReader();
          while (true) {
            const { done } = await reader.read();
            if (done) break;
          }
        }
      }
    },
    [isReplay],
  );

  const bootStartedRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || bootStartedRef.current) return;
    bootStartedRef.current = true;
    const params = new URLSearchParams(window.location.search);

    if (isReplay) {
      const rec = params.get("recording");
      const atStr = params.get("at");
      const parsedAt = atStr ? Number.parseInt(atStr, 10) : undefined;
      const targetRec = rec ?? REPLAY_CATALOG[0]?.id ?? "dutybound-approval";
      setSelectedRecording(targetRec);
      setReplayAtSeq(Number.isFinite(parsedAt) ? parsedAt : undefined);
      replayTransportRef.current?.updateConfig({
        recordingId: targetRec,
        atSeq: Number.isFinite(parsedAt) ? parsedAt : undefined,
        branch: undefined,
      });
      setMessages([]);
      void sendMessage({ text: `Replay ${targetRec}` });
      return;
    }

    const urlRunId = params.get("run_id");
    void (async () => {
      await loadWorkspaceData();
      if (urlRunId) {
        await reattachToRun(urlRunId);
      }
    })();
  }, [isReplay, loadWorkspaceData, reattachToRun, sendMessage, setMessages]);

  const handleSwitchUser = async (userId: "user_a" | "user_b") => {
    setSwitchingUser(true);
    try {
      await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      setReattachedState(null);
      setMessages([]);
      setActiveRunId(null);
      await loadWorkspaceData();
    } finally {
      setSwitchingUser(false);
    }
  };

  const handleCreateSession = async () => {
    const res = await fetch("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: `Review ${new Date().toLocaleTimeString()}`,
        backend,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { session: SessionSummary };
      setActiveSessionId(data.session.id);
      await loadWorkspaceData();
    }
  };

  const handleSubmitPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    if (!isReplay && !principal) {
      await handleSwitchUser("user_a");
    }
    setReattachedState(null);
    setFeedbackBanner(null);
    announcedLenRef.current = 0;
    streamStartAtRef.current = performance.now();
    ttftMsRef.current = null;
    setMessages([]);
    await sendMessage({ text: prompt.trim() });
    await loadWorkspaceData();
  };

  const handleExplicitStop = async () => {
    const targetRunId = projected.runId ?? activeRunId;
    if (!targetRunId || isReplay) return;
    await fetch(`/api/runs/${encodeURIComponent(targetRunId)}/cancel`, {
      method: "POST",
    });
    await reattachToRun(targetRunId);
  };

  const handleApprovalDecide = async (
    approvalId: string,
    actionHash: string,
    decision: "approved" | "rejected",
    reason: string,
  ) => {
    if (isReplay) {
      setReplayBranch(decision);
      replayTransportRef.current?.updateConfig({
        recordingId: selectedRecording,
        branch: decision,
        atSeq: undefined,
      });
      setMessages([]);
      await sendMessage({ text: `Branch ${decision}` });
      return;
    }

    const res = await fetch(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId: projected.runId ?? activeRunId,
        actionHash,
        decision,
        reason,
        seq: projected.lastSeq,
        traceId: projected.traceId,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { feedback_id?: string };
      setFeedbackBanner(
        `Decision recorded (${decision}) and queued to Holdout (${data.feedback_id ?? "ok"}).`,
      );
      const targetRunId = projected.runId ?? activeRunId;
      if (targetRunId) {
        await reattachToRun(targetRunId);
      }
    }
  };

  const handleFeedback = async (rating: "up" | "down") => {
    if (isReplay) {
      setFeedbackBanner(`Static replay feedback previewed (${rating}: ${reasonCode}).`);
      return;
    }
    if (!projected.runId || !projected.traceId) return;
    const res = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        run_id: projected.runId,
        seq: projected.lastSeq,
        trace_id: projected.traceId,
        backend: projected.backend ?? backend,
        target_kind: "answer",
        approval_id: null,
        rating,
        reason_code: reasonCode,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { feedback?: { feedback_id: string } };
      setFeedbackBanner(
        `Feedback ${data.feedback?.feedback_id ?? ""} scored into Holdout online suite.`,
      );
    }
  };

  const handleLoadReplay = async (recId: string, atSeq?: number) => {
    setSelectedRecording(recId);
    setReplayBranch(undefined);
    setReplayAtSeq(atSeq);
    replayTransportRef.current?.updateConfig({
      recordingId: recId,
      atSeq,
      branch: undefined,
    });
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("recording", recId);
      if (typeof atSeq === "number") nextUrl.searchParams.set("at", String(atSeq));
      else nextUrl.searchParams.delete("at");
      window.history.replaceState({}, "", nextUrl.toString());
    }
    setMessages([]);
    await sendMessage({ text: `Replay ${recId}` });
  };

  const isStreaming =
    status === "streaming" ||
    status === "submitted" ||
    projected.status === "running" ||
    projected.status === "awaiting_approval";

  const canApprove = Boolean(principal?.scope.includes("dutybound:approve")) || isReplay;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <DeskHeader
        principal={principal}
        onSwitchUser={isReplay ? undefined : handleSwitchUser}
        switchingUser={switchingUser}
      />

      <main id="main-content" className="mx-auto grid max-w-7xl gap-4 p-4 lg:grid-cols-12 sm:p-6">
        {/* Left Sidebar: Sessions / Runs / Recordings */}
        <aside className="space-y-4 lg:col-span-3" aria-label="Sessions and recordings">
          {isReplay ? (
            <section className="rounded-xl border border-slate-300 bg-white p-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Sanitised Replay Scenarios
              </h2>
              <ul className="mt-2 space-y-1.5">
                {REPLAY_CATALOG.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => handleLoadReplay(entry.id)}
                      className={`w-full rounded-lg border p-2 text-left text-xs transition ${
                        selectedRecording === entry.id
                          ? "border-sky-900 bg-sky-50 font-semibold text-slate-950"
                          : "border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>{entry.title}</span>
                        <span className="mono text-[10px] uppercase text-slate-600">
                          {entry.backend}
                        </span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-3 border-t border-slate-200 pt-2">
                <button
                  type="button"
                  onClick={() => handleLoadReplay("dutybound-approval", 4)}
                  className="w-full rounded border border-slate-400 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-900 hover:bg-slate-100"
                >
                  Jump to ?at=4 (Citation + Span)
                </button>
              </div>
            </section>
          ) : (
            <>
              <section className="rounded-xl border border-slate-300 bg-white p-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Review Sessions
                  </h2>
                  <button
                    type="button"
                    onClick={handleCreateSession}
                    className="inline-flex items-center gap-1 rounded border border-slate-400 px-2 py-0.5 text-xs font-semibold text-slate-900 hover:bg-slate-100"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    New
                  </button>
                </div>
                {sessions.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-600">
                    Sign in as User A or User B to manage persistent PostgreSQL sessions.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {sessions.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSessionId(s.id);
                            if (s.active_run_id) void reattachToRun(s.active_run_id);
                          }}
                          className={`w-full rounded px-2 py-1.5 text-left text-xs ${
                            activeSessionId === s.id
                              ? "bg-slate-900 font-semibold text-white"
                              : "bg-slate-50 text-slate-800 hover:bg-slate-100"
                          }`}
                        >
                          <div className="truncate">{s.title}</div>
                          <div className="mono text-[10px] opacity-80">{s.backend}</div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-xl border border-slate-300 bg-white p-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Server-Resident Runs
                </h2>
                <ul className="mt-2 space-y-1.5">
                  {runs.slice(0, 8).map((r) => (
                    <li key={r.run_id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== "undefined") {
                            const nextUrl = new URL(window.location.href);
                            nextUrl.searchParams.set("run_id", r.run_id);
                            window.history.replaceState({}, "", nextUrl.toString());
                          }
                          void reattachToRun(r.run_id);
                        }}
                        className={`w-full rounded border p-2 text-left text-xs ${
                          (projected.runId ?? activeRunId) === r.run_id
                            ? "border-sky-900 bg-sky-50 font-semibold"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="mono truncate text-[11px]">{r.run_id}</span>
                          <span className="mono rounded bg-slate-100 px-1 text-[10px]">
                            {r.state}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-600">{r.query}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowVoiceDrawer((v) => !v)}
            data-testid="toggle-voice-drawer"
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-sky-900 bg-sky-50 px-3 py-2.5 text-xs font-bold text-sky-950 hover:bg-sky-100"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            {showVoiceDrawer ? "Hide Voice Channel" : "Open Hindi/English Voice Channel"}
          </button>
        </aside>

        {/* Center Main Desk: Prompt, Streamed Markdown, Tool Timeline, Approval Cards */}
        <section className="space-y-4 lg:col-span-6" aria-label="Reviewer desk workspace">
          {!isReplay && (
            <form
              onSubmit={handleSubmitPrompt}
              className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="backend-select" className="text-xs font-semibold text-slate-800">
                    Backend
                  </label>
                  <select
                    id="backend-select"
                    value={backend}
                    onChange={(e) => setBackend(e.target.value as "dutybound" | "citeright")}
                    className="rounded border border-slate-400 bg-white px-2 py-1 text-xs font-medium text-slate-950"
                  >
                    <option value="dutybound">Dutybound (C4 Agent + Approvals)</option>
                    <option value="citeright">CiteRight (C3 Cited Retrieval)</option>
                  </select>

                  <label htmlFor="scenario-select" className="text-xs font-semibold text-slate-800">
                    Scenario
                  </label>
                  <select
                    id="scenario-select"
                    value={scenario}
                    onChange={(e) => setScenario(e.target.value)}
                    className="rounded border border-slate-400 bg-white px-2 py-1 text-xs font-medium text-slate-950"
                  >
                    <option value="">Auto</option>
                    <option value="happy_approval">Inline Approval + Span</option>
                    <option value="mid_tool_interrupt">Long Tool (Test Stop)</option>
                    <option value="reattach_resume">Reattach Resume</option>
                    <option value="expired_approval">Expired Approval</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  {(projected.runId ?? activeRunId) && (
                    <button
                      type="button"
                      data-testid="reattach-btn"
                      onClick={() => {
                        const rid = projected.runId ?? activeRunId;
                        if (rid) void reattachToRun(rid);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-400 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 hover:bg-slate-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reattach
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="stop-run-btn"
                    disabled={!isStreaming || !(projected.runId ?? activeRunId)}
                    onClick={handleExplicitStop}
                    className="inline-flex items-center gap-1 rounded bg-rose-800 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-900 disabled:bg-slate-300 disabled:text-slate-600"
                  >
                    <Square className="h-3 w-3" aria-hidden="true" />
                    Stop Run
                  </button>
                </div>
              </div>

              <div className="mt-3 flex gap-2">
                <label htmlFor="desk-prompt" className="sr-only">
                  Regulatory review prompt
                </label>
                <textarea
                  id="desk-prompt"
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-400 bg-white p-2.5 text-sm text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
                />
                <button
                  type="submit"
                  data-testid="submit-prompt-btn"
                  disabled={status === "streaming" || status === "submitted"}
                  className="inline-flex items-center gap-1.5 self-end rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:bg-slate-400"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Run
                </button>
              </div>
            </form>
          )}

          {showVoiceDrawer && <VoicePanel />}

          {/* Run Status & Reattach Metadata Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono font-bold text-slate-950">
                run: {projected.runId ?? "none"}
              </span>
              <span
                data-testid="run-status-pill"
                className={`mono rounded px-2 py-0.5 font-semibold ${
                  projected.status === "completed"
                    ? "bg-emerald-100 text-emerald-950"
                    : projected.status === "cancelled" || projected.status === "rejected"
                      ? "bg-rose-100 text-rose-950"
                      : projected.status === "awaiting_approval"
                        ? "bg-amber-100 text-amber-950"
                        : "bg-sky-100 text-sky-950"
                }`}
              >
                {projected.status}
              </span>
              {projected.a2aState && (
                <span className="mono rounded border border-slate-300 px-1.5 py-0.5 text-[11px]">
                  A2A: {projected.a2aState}
                </span>
              )}
              {projected.origin && (
                <span className="mono rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                  {projected.origin}
                </span>
              )}
            </div>
            <div className="mono flex items-center gap-3 text-[11px] text-slate-700">
              <span>seq: {projected.lastSeq}</span>
              {projected.asOf && <span>asOf: {projected.asOf}</span>}
              {projected.traceId && (
                <a
                  href={`/traces?run_id=${encodeURIComponent(projected.runId ?? "")}`}
                  className="font-semibold text-sky-900 underline"
                >
                  C6 Trace
                </a>
              )}
            </div>
          </div>

          {/* Streamed Answer Region */}
          <article
            aria-busy={isStreaming ? "true" : "false"}
            aria-label="Streamed regulatory analysis"
            className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm"
          >
            <div className="sr-only" aria-live="polite">
              {liveAnnouncement}
            </div>

            {projected.resumedDividers.map((div) => (
              <div
                key={`resume-${div.seq}`}
                data-testid="resume-divider"
                className="mono mb-3 flex items-center gap-2 rounded border border-sky-700 bg-sky-50 px-2.5 py-1 text-xs text-sky-950"
              >
                <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Reattached cleanly from seq={div.fromSeq} ({div.reason})
              </div>
            ))}

            {projected.error && (
              <div
                role="alert"
                data-testid="run-error-banner"
                className="mb-3 flex items-start gap-2 rounded-lg border border-rose-800 bg-rose-50 p-3 text-xs text-rose-950"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <div className="mono font-bold">{projected.error.reasonCode}</div>
                  <div>{projected.error.message}</div>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-3 rounded-lg border border-rose-800 bg-rose-50 p-3 text-xs text-rose-950"
              >
                {error.message}
              </div>
            )}

            <div data-testid="streamed-answer" className="prose prose-sm max-w-none text-slate-950">
              {projected.text ? (
                <Streamdown>{projected.text}</Streamdown>
              ) : (
                <p className="text-xs text-slate-600">
                  {isStreaming
                    ? "Streaming Zod-validated RunEvent frames..."
                    : "Submit a regulatory prompt or select a recording to begin review."}
                </p>
              )}
            </div>

            {projected.citations.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-200 pt-2">
                {projected.citations.map((c, idx) => (
                  <button
                    key={`${c.doc_id}-${c.clause_id}-${c.span.start}-${c.span.end}`}
                    type="button"
                    onClick={() => setSelectedCitationIdx(idx)}
                    className={`mono rounded border px-2 py-0.5 text-xs font-semibold ${
                      selectedCitationIdx === idx
                        ? "border-sky-900 bg-sky-900 text-white"
                        : "border-slate-300 bg-slate-50 text-slate-900"
                    }`}
                  >
                    [{idx + 1}] {c.doc_id} · asOf {c.asOf}
                  </button>
                ))}
              </div>
            )}
          </article>

          {/* Inline Approval Cards */}
          {projected.approvals.map((appr) => (
            <ApprovalCard
              key={appr.approvalId}
              approval={appr}
              canApprove={canApprove}
              onDecide={handleApprovalDecide}
            />
          ))}

          {/* Interruptible Tool-Call Timeline */}
          <section
            aria-label="Tool call timeline"
            className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm"
          >
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Tool-Call Timeline ({projected.toolCalls.length})
            </h2>

            {projected.toolCalls.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600">No tool calls recorded yet.</p>
            ) : (
              <ol className="mt-2 space-y-2">
                {projected.toolCalls.map((tc) => (
                  <li
                    key={tc.toolCallId}
                    data-testid={`tool-step-${tc.toolCallId}`}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="mono font-bold text-slate-950">{tc.toolName}</span>
                        <span
                          className={`mono rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            tc.status === "completed"
                              ? "bg-emerald-100 text-emerald-950"
                              : tc.status === "failed"
                                ? "bg-rose-100 text-rose-950"
                                : "bg-sky-100 text-sky-950"
                          }`}
                        >
                          {tc.status}
                        </span>
                      </div>
                      <div className="mono text-[11px] text-slate-600">
                        {tc.durationMs !== null ? `${tc.durationMs} ms` : "in flight"}
                      </div>
                    </div>
                    <div className="mono mt-1 text-[11px] text-slate-700">
                      args: {JSON.stringify(tc.redactedArgs)}
                    </div>
                    {tc.resultSummary && (
                      <div className="mt-1 text-xs text-slate-800">{tc.resultSummary}</div>
                    )}
                    {(tc.approvalId || tc.idempotencyKey) && (
                      <div className="mono mt-1 flex flex-wrap gap-3 text-[11px] text-emerald-900">
                        {tc.approvalId && <span>approval: {tc.approvalId}</span>}
                        {tc.idempotencyKey && <span>idempotency_key: {tc.idempotencyKey}</span>}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Feedback & Usage Footer */}
          <footer className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="feedback-reason" className="text-xs font-semibold text-slate-800">
                  Feedback Reason
                </label>
                <select
                  id="feedback-reason"
                  value={reasonCode}
                  onChange={(e) => setReasonCode(e.target.value)}
                  className="mono rounded border border-slate-400 bg-white px-2 py-1 text-xs text-slate-950"
                >
                  {REASON_CODES.map((rc) => (
                    <option key={rc} value={rc}>
                      {rc}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="feedback-up-btn"
                  onClick={() => handleFeedback("up")}
                  className="inline-flex items-center gap-1 rounded border border-emerald-800 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-950 hover:bg-emerald-100"
                >
                  <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Accurate
                </button>
                <button
                  type="button"
                  data-testid="feedback-down-btn"
                  onClick={() => handleFeedback("down")}
                  className="inline-flex items-center gap-1 rounded border border-rose-800 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-950 hover:bg-rose-100"
                >
                  <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                  Flag Issue
                </button>
              </div>

              {projected.usage && (
                <div className="mono flex flex-wrap items-center gap-3 text-xs text-slate-800">
                  <span>in: {projected.usage.input_tokens}</span>
                  <span>cached: {projected.usage.cached_tokens}</span>
                  <span>out: {projected.usage.output_tokens}</span>
                  <span className="font-bold text-slate-950">
                    cost: ₹{projected.usage.cost_inr.toFixed(4)}
                  </span>
                </div>
              )}
            </div>

            {feedbackBanner && (
              <div
                role="status"
                data-testid="feedback-status-banner"
                className="mt-2 flex items-center gap-1.5 rounded border border-emerald-800 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-950"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{feedbackBanner}</span>
              </div>
            )}
          </footer>
        </section>

        {/* Right Panel: Citations & Highlighted Source Span Inspector */}
        <aside className="space-y-4 lg:col-span-3" aria-label="Cited sources and highlighted spans">
          <section className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm">
            <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Citations &amp; Source Spans ({projected.citations.length})
            </h2>

            {projected.disclaimer && (
              <p className="mt-2 rounded bg-slate-100 px-2.5 py-1.5 text-[11px] text-slate-700">
                {projected.disclaimer}
              </p>
            )}

            {projected.citations.length === 0 ? (
              <p className="mt-3 text-xs text-slate-600">
                No regulatory citations emitted in this stream yet.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                {projected.citations.map((cit, idx) => (
                  <CitationHighlight
                    key={`${cit.doc_id}-${cit.clause_id}-${cit.span.start}`}
                    citation={cit}
                    index={idx}
                    highlighted={selectedCitationIdx === idx}
                  />
                ))}
              </div>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}
