# ControlRoom Product Requirements Document (PRD)

**Product:** ControlRoom
**Status:** Baseline v1.0
**Domain:** Indian Financial Regulation Compliance Review (RBI and SEBI)

---

## 1. Problem Statement

Compliance teams reviewing automated regulatory analysis face three recurring operational failures in conventional chat interfaces:

1. **Unverified evidence:** Plain text responses hide which regulatory clauses were retrieved, which character spans support a claim, and which `as_of` effective date governed the lookup.
2. **Ephemeral execution state:** Browser refreshes or network drops lose in-flight agent trajectories, while missing explicit cancellation controls leave mutating tool workflows running unattended.
3. **Disconnected evaluation loops:** Thumbs-up and thumbs-down clicks go into generic analytics tables detached from `run_id`, sequence numbers (`seq`), and OpenTelemetry traces, preventing timely regression testing.

ControlRoom solves these gaps by serving as a typed reviewer's desk, approval queue, allowlisted OpenTelemetry trace viewer, sub-minute online evaluation dashboard, and read-only Hindi and English voice channel over Dutybound (C4) and CiteRight (C3) streams.

---

## 2. Target Users

| Persona                       | Role              | Primary Environment                                 | Core Responsibility                                                                                                                                                        |
| ----------------------------- | ----------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Compliance Analyst**        | Primary reviewer  | Reviewer Console (`/`), Voice Channel               | Submits regulatory queries, inspects inline citations with highlighted spans and `as_of` dates, interrupts or reattaches active runs, and logs quality feedback            |
| **Designated Approver**       | Sign-off officer  | Approval Queue (`/approvals`), Inline Approval Card | Reviews pending external write proposals alongside bound `action_hash`, risk tier, expiry, highlighted clause span, and `as_of` date before approving or rejecting         |
| **AI Platform / QA Engineer** | System maintainer | Trace Viewer (`/traces`), Eval Dashboard (`/evals`) | Audits tool calls, token counts, and list-price INR costs via allowlisted OpenTelemetry spans, and monitors click-to-Holdout online case freshness and CI regression gates |

---

## 3. Jobs To Be Done (JTBD)

1. **Verify regulatory provenance before deciding:** When inspecting an AI-assisted assessment or approval request, the reviewer needs the exact cited document, clause ID, highlighted character span, and `as_of` effective date visible directly beside the decision controls.
2. **Recover and interrupt server-resident runs safely:** When a browser tab disconnects mid-stream or an agent invokes an unwanted tool, the reviewer needs deterministic `run_id` reattachment (`after=<seq>`) without duplicate tool steps, and an explicit server `POST` stop control that halts execution cleanly.
3. **Enforce per-user data boundaries:** Signed-in reviewers must carry their own verified identity and audience-bound token to the retrieval service so different tenants and ACL groups see strictly authorized clauses.
4. **Turn every decision into an automated evaluation case:** Reviewer approvals, rejections, and quality ratings must flow into structured C2 storage and online evaluation scoring within 60 seconds, with zero raw prompt or response prose stored in telemetry logs.
5. **Inspect execution cost and tool telemetry offline:** Platform engineers must trace tool calls, input/cached/output token counts, and INR costs through a single pinned OpenTelemetry module without external SaaS dependencies or PII leaks.
6. **Query cited regulatory summaries hands-free:** Analysts must ask read-only regulatory questions in Hindi or English over a local voice channel, interrupt playback mid-sentence, and stay strictly blocked from triggering write mutations by voice.

---

## 4. Functional Scope & Architecture

### In Scope

- **Unified Reviewer Console (`/`):** Session management, backend selector (Dutybound / CiteRight), streaming Markdown output (`aria-busy` and sentence-batched `aria-live`), interruptible tool-call timeline, clickable `[n]` inline citations, highlighted source span inspector with `as_of` date, and inline Approval Cards.
- **Server-Resident Lifecycle & Reattachment:** PostgreSQL 17+ persistence for review sessions, runs, sequence-indexed `run_events`, approvals, and append-only audit logs, paired with `?run_id=<id>` and `after=<seq>` SSE stream resumption and explicit `POST /api/runs/<id>/cancel`.
- **Two-User Audience-Bound Authentication:** OIDC Auth Code + PKCE session cookies forwarding each signed-in user's own audience-bound JWT (`aud=mcp://citeright`) to CiteRight.
- **Approval Queue (`/approvals`):** Tenant-scoped pending queue synced with A2A `working` task states, displaying risk level, expiration state, bound `action_hash`, and highlighted source span beside Approve/Reject controls.
- **Allowlisted Trace Viewer (`/traces`):** Reads run spans through a single pinned OpenTelemetry GenAI mapping module (`gen_ai.provider.name`), surfacing tool invocations, token breakdown, and list-price INR cost with zero prompt/response PII.
- **Online Eval Dashboard (`/evals`):** Surfaces offline CI gate metrics alongside live online scoring (`candidates.jsonl` and `results.json`), proving sub-minute ingestion for submitted feedback IDs.
- **Post-Desk Hindi & English Voice Channel:** Local GPU speech-to-text and text-to-speech pipeline supporting read-only cited queries in Hindi and English with explicit barge-in interruption and a stated latency budget.
- **Zero-Egress Static Replay (`bhaskarjha.dev`):** Static export build (`CONTROLROOM_BUILD_TARGET=replay`) feeding sanitised JSONL recordings through the identical Zod `RunEvent` translator (`?recording=<id>&at=<seq>`) with zero off-origin requests.

### Explicit Non-Goals

- Direct LLM prompting, agent planning, or vector retrieval logic inside the Next.js UI codebase.
- External hosted tracing SaaS dependencies.
- Multi-provider LLM proxy wrappers.
- Unapproved or voice-initiated write mutations.
- Exposing live LLM API keys or unauthenticated backends on the public static replay domain.
- Reporting external practitioner review timing or inter-rater disagreement metrics prior to real external pilot sessions.

---

## 5. Success Metrics & Release Gates

| Area                           | Metric                                                                                                        | Release Target                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Contract & Stream Fidelity** | Schema-valid `RunEvent` frames; lost/duplicated events on `after=<seq>` reconnect                             | `100%` valid (`0` `any` types at contract seams); `0` lost or duplicated steps across `>= 1,000` property test runs |
| **End-to-End Workflows**       | Playwright suites (`streaming`, `interrupt`, `approve`, `reattach`, `auth`, `replay`)                         | `100%` pass rate; `0` cross-tenant document leaks across two distinct test principals                               |
| **Online Eval Freshness**      | Click-to-Holdout online case latency (`n >= 50` decisions)                                                    | `max < 60.0 s` across all processed `feedback_id` entries                                                           |
| **Accessibility**              | Lighthouse Accessibility (6 states, desktop + mobile), `@axe-core/playwright`, manual keyboard/SR audit       | Lighthouse `>= 90`; `0` serious/critical axe violations; manual checklist signed off                                |
| **Trace Governance**           | C6 OTel attribute completeness and PII scrubbing                                                              | `100%` spans via pinned C6 module; `0` prompt/response PII fields leaked                                            |
| **Voice Channel**              | End-to-end local GPU turnaround (`RTX 3500 Ada 12 GB`), Hindi & English task success, barge-in stop, `pass^k` | Meets stated local latency budget; clean barge-in cancellation; measured Hindi & English `pass^k`                   |
| **Static Replay Security**     | Off-origin network requests during replay playback                                                            | `0` off-origin requests (`connect-src 'self'`)                                                                      |

---

## 6. Release Governance

A release requires all automated CI gates (`make check`, `make eval`), an evaluation-backed ship/no-ship launch memo (`docs/launch-memo.md`), and a post-launch operational review (`docs/post-launch-review.md`) with clear separation between automated pipeline verification and external practitioner pilot metrics.
