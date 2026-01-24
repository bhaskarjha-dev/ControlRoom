# ControlRoom Architecture

ControlRoom separates UI streaming state, contract validation, server-resident persistence, identity forwarding, telemetry projection, and voice I/O into strict, independently testable layers.

---

## 1. System Topology

```mermaid
flowchart LR
  subgraph Client["Browser Client (Next.js 16 + React 19 + @ai-sdk/react)"]
    Console["Reviewer Console (/)"]
    Queue["Approval Queue (/approvals)"]
    Traces["C6 Trace Viewer (/traces)"]
    Evals["Eval Dashboard (/evals)"]
    VoiceUI["Voice Drawer (/voice)"]
  end

  subgraph Core["Shared Pure Modules"]
    Trans["src/translate/ (Strict Zod RunEvent union + UIMessageChunk mapper)"]
    Replay["src/replay/ (ReplayChatTransport over JSONL recordings)"]
  end

  subgraph Server["Live Next.js Standalone Server (C7 OCI)"]
    API["BFF Routes (/api/chat, /api/runs, /api/approvals, /api/feedback, /api/traces, /api/evals)"]
    Auth["src/auth/ (OIDC PKCE session + audience-bound CiteRight token forwarder)"]
    Otel["src/telemetry/ (Pinned C6 OTel GenAI module + atomic C2 JSONL writer)"]
    PG[("PostgreSQL 18 (sessions, runs, run_events, approvals, audit_log)")]
  end

  subgraph Services["Standalone Backends & Scorers"]
    Mock["tools/mock-backends/ (C3, C4, A2A working, RS256 OIDC/JWKS, optional LIVE=1 llm.py)"]
    Scorer["tools/online-scorer/ (C2 online batch scorer outputting results.json + candidates.jsonl)"]
    VoiceSrv["voice/ (Local CUDA RTX 3500 Ada 12 GB STT/TTS read-only server)"]
  end

  Console --> Trans
  Console --> API
  Queue --> API
  Traces --> API
  Evals --> API
  VoiceUI --> VoiceSrv
  API --> Auth
  API --> Otel
  API <--> PG
  API --> Mock
  Otel --> Scorer
  VoiceSrv --> Mock
  Replay -.-> Trans
```

---

## 2. Core Architectural Invariants

1. **Single Pure Stream Translator (`src/translate/`):**
   Every SSE frame from Dutybound (C4) or CiteRight (C3) is validated at runtime against a strict Zod v4 `RunEvent` union before reaching React state. Events carry integer `seq` cursors (`id: <seq>`). Duplicate or stale sequence numbers (`seq <= lastSeq`) are suppressed cleanly, unknown future event types increment `unknown_event_count` without throwing, and validated events project deterministically into `@ai-sdk/react` `UIMessageChunk` streams alongside structured citation, tool-call, approval, and usage panels.

2. **Server-Resident Runs & Explicit Cancellation:**
   Execution state never lives solely in browser memory. `POST /api/chat` creates a persisted run row in PostgreSQL (`runs`), proxies upstream events into `run_events`, and streams frames to the client. Reloading or reconnecting with `?run_id=<id>` invokes `GET /api/runs/<id>/events?after=<seq>` (also reading `Last-Event-ID`), replaying missed persisted events before attaching to live frames without duplicating completed tool steps. Stopping an active run sends an explicit `POST /api/runs/<id>/cancel` request to Dutybound and awaits `run.finished` (`cancelled_by_caller`).

3. **Verified Two-User Identity & Token Forwarding:**
   Live mode enforces OIDC Auth Code + PKCE (`HttpOnly` cookie, `Origin` check). Server-side proxy routes never read tenant or group identity from client request bodies; instead, `src/auth/forward.ts` extracts the authenticated principal's audience-bound JWT (`aud=mcp://citeright`) and forwards it directly to CiteRight `/v1/search` and `/v1/answer`.

4. **Inline Evidence Beside Every Decision:**
   Both inline Approval Cards on `/` and rows on `/approvals` bind each `approval_id` and `action_hash` to its linked regulatory citation, highlighted source passage offsets (`span.start` to `span.end`), and document `as_of` effective date. Expired approvals disable action buttons immediately.

5. **Pinned C6 OpenTelemetry & Sub-Minute C2 Online Loop:**
   Telemetry mapping is isolated in `src/telemetry/otel.ts`, using `gen_ai.provider.name`, W3C `traceparent` and `baggage` (`app.run_id`, `app.tenant`, `app.eval.case_id`), and list-price INR calculations from `contracts/prices.yaml`. Raw prompt and response text is never recorded in public traces or `feedback.jsonl`. Feedback clicks and approval decisions trigger the C2 online scorer (`tools/online-scorer/score_online.py`), landing in `candidates.jsonl` and `results.json` within 60 seconds.

6. **Dual Live / Static-Replay Build:**
   Building with `CONTROLROOM_BUILD_TARGET=live` produces the C7 Next.js `standalone` server. Building with `CONTROLROOM_BUILD_TARGET=replay` (`scripts/build-replay.mjs`) excludes server-only API/DB/auth routes and compiles a pure static export (`out/`) driven by `ReplayChatTransport` over `recordings/v1/*.jsonl` with strict `connect-src 'self'` CSP for `bhaskarjha.dev`.

7. **Read-Only Post-Desk Local Voice Channel:**
   The `voice/` FastAPI service executes open STT (`faster-whisper` on CUDA RTX 3500 Ada 12 GB) and open Hindi/English TTS locally, queries CiteRight strictly read-only, and supports immediate mid-playback barge-in cancellation.
