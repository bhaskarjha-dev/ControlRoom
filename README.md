# ControlRoom

**Typed reviewer's desk, allowlisted OpenTelemetry trace viewer, sub-minute evaluation loop, and local Hindi/English voice channel for human-in-the-loop compliance workflows.**

## Verified Evidence

<!-- EVIDENCE_START -->
| ID                         | Claim                                                                                     | Metric                                                                | Value [CI]                                                                                |    n | Method                                                                  | Command                      | Date       | Commit    | Hardware                                                                   | Results                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---: | ----------------------------------------------------------------------- | ---------------------------- | ---------- | --------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `CR-AC7-OUTSIDE-REVIEWERS` | Outside reviewers session timing and inter-reviewer disagreement rate                     | Review time per ticket and disagreement rate                          | withheld (awaiting live external practitioner sessions) (n/a)                             |    0 | External practitioner sessions (never simulated)                        | `Reported post-pilot`        | 2026-02-22 | `b6620a9` | Human practitioners                                                        | [results/outside-reviewers/README.md](results/outside-reviewers/README.md)                               |
| `CR-E2E-FLOWS`             | Playwright E2E suites (streaming, interrupt, approve, reattach, two-user ACL)             | Passing E2E suites and cross-tenant leak count                        | 5/5 passed; 0 leaks (exact)                                                               |    5 | Playwright headless Chromium + @axe-core/playwright + PostgreSQL 18     | `make eval SUITE=e2e`        | 2026-02-22 | `8c90bc9` | chromium-playwright-1.65                                                   | [results/e2e/2026-02-22-8c90bc9/results.json](results/e2e/2026-02-22-8c90bc9/results.json)               |
| `CR-A11Y-LIGHTHOUSE`       | Lighthouse accessibility score >= 90 across console routes plus manual keyboard/SR checks | Minimum Lighthouse accessibility score and axe serious/critical count | min 100/100; 0 axe critical (exact)                                                       |    6 | Lighthouse CLI + @axe-core/playwright + docs/a11y-manual-check.md       | `make eval SUITE=lighthouse` | 2026-02-22 | `8c90bc9` | lighthouse-chromium                                                        | [results/lighthouse/2026-02-22-8c90bc9/results.json](results/lighthouse/2026-02-22-8c90bc9/results.json) |
| `CR-AC2-FRESHNESS`         | Every reviewer decision reaches Holdout online case storage within 60 seconds             | p95 and max click-to-Holdout latency (seconds)                        | p95 0.4993 s; max 0.9146 s (< 60 s) (exact)                                               |   50 | Live /api/feedback through C2 JSONL and score_online.py into /api/evals | `make eval SUITE=freshness`  | 2026-02-16 | `4cbc440` | local-pg18-online-scorer                                                   | [results/freshness/2026-02-16-4cbc440/results.json](results/freshness/2026-02-16-4cbc440/results.json)   |
| `CR-AC4-FIDELITY`          | Zod RunEvent stream validation, after=<seq> reattach, and explicit POST stop              | Fuzzed SSE traces passed and duplicate/lost tool steps                | 1000 property runs passed; 0 duplicates (exact)                                           | 1000 | Vitest + fast-check property fuzzing + C4 schema validation             | `make eval SUITE=fidelity`   | 2026-02-16 | `4cbc440` | Node 25 / Vitest                                                           | [results/fidelity/2026-02-16-4cbc440/results.json](results/fidelity/2026-02-16-4cbc440/results.json)     |
| `CR-C6-CONTRACTS`          | Contract schemas (C2/C3/C4/C5/C8) and allowlisted C6 OTel trace viewer (zero PII)         | Schema checks passed and PII fields leaked                            | 3/3 passed; 0 PII (exact)                                                                 |    3 | AJV Draft 2020-12 + C6 OTel attribute scrubber audit                    | `make eval SUITE=contracts`  | 2026-02-16 | `4cbc440` | Node 25 / AJV                                                              | [results/contracts/2026-02-16-4cbc440/results.json](results/contracts/2026-02-16-4cbc440/results.json)   |
| `CR-AC5-UX-TRACES`         | Live run UX timing and allowlisted C6 trace spans with INR pricing                        | p95 TTFT and C6 span PII count                                        | p95 265 ms; 0 PII (exact)                                                                 |    3 | Live C3/C4 run telemetry + pinned C6 OTel trace reader                  | `make eval SUITE=ux`         | 2026-02-16 | `4cbc440` | local-c3-c4-c6                                                             | [results/ux/2026-02-16-4cbc440/results.json](results/ux/2026-02-16-4cbc440/results.json)                 |
| `CR-AC9-VOICE`             | Read-only Hindi & English voice channel within 2,500 ms budget on RTX 3500 Ada 12 GB      | EN/HI task success, pass^3 consistency, and p95 latency               | EN 100% / HI 75.0%; pass^3 87.5%; p95 1669.15 ms (EN [0.7575, 1.0] / HI [0.4677, 0.9111]) |   24 | Local faster-whisper-small CUDA + Piper ONNX TTS + barge-in checks      | `make eval SUITE=voice`      | 2026-02-22 | `8c90bc9` | NVIDIA RTX 3500 Ada 12 GB (CUDA float16 faster-whisper-small + Piper ONNX) | [results/voice/2026-02-22-8c90bc9/results.json](results/voice/2026-02-22-8c90bc9/results.json)           |
| `CR-STATIC-REPLAY`         | Zero-egress static replay export for bhaskarjha.dev (?recording=&at=)                     | Off-origin network requests during full replay session                | 0 off-origin requests (exact)                                                             |    1 | Playwright request listener over built out/ static bundle               | `make eval SUITE=replay`     | 2026-02-22 | `8c90bc9` | Static export (Cloudflare Workers assets)                                  | [results/replay/2026-02-22-8c90bc9/results.json](results/replay/2026-02-22-8c90bc9/results.json)         |
<!-- EVIDENCE_END -->

> **Outside Reviewer Note:** Metrics for external practitioner review time per ticket and inter-reviewer disagreement rate remain explicitly `withheld` in `evidence.json` and [results/outside-reviewers/README.md](results/outside-reviewers/README.md) until live external practitioner sessions run.

---

## Architecture Overview

ControlRoom separates stream contract translation, server-resident persistence, identity forwarding, telemetry projection, and static replay into strictly typed TypeScript and Python modules:

- **Strict Zod `RunEvent` Translator (`src/translate/`):** Validates every Dutybound (C4) and CiteRight (C3) SSE frame against a strict Zod v4 discriminated union, enforces monotonic `seq` ordering and duplicate suppression on `after=<seq>` reconnects, tolerates unknown future event names cleanly, and bridges events into `@ai-sdk/react` `useChat` via custom `ChatTransport` adapters (`LiveChatTransport` and `ReplayChatTransport`).
- **Server-Resident Runs & PostgreSQL 18 (`src/server/runs.ts`, `src/db/`, `migrations/`):** Persists review sessions, active runs, sequence-indexed `run_events`, pending/decided approvals, and immutable `audit_log` entries. Browser disconnects reattach cleanly via `?run_id=<id>` and `after=<seq>`, while **Stop Run** executes an explicit `POST /api/runs/<id>/cancel` server cancellation.
- **Two-User Audience-Bound Auth (`src/auth/`):** OIDC Auth Code + PKCE (`HttpOnly` cookie, `Origin` check) forwards each signed-in user's own audience-bound RS256 JWT (`aud=mcp://citeright`) to CiteRight, tested end to end across `user_a` (`tenant_a`, approver) and `user_b` (`tenant_b`, read-only).
- **Inline Evidence Beside Decisions (`src/components/ApprovalCard.tsx`, `/approvals`):** Renders the bound `action_hash`, risk tier, expiration countdown, structured action preview, linked citation, `<mark>` highlighted source span, and `asOf` effective date directly beside Approve/Reject controls.
- **Pinned C6 Trace Viewer & Sub-Minute C2 Holdout Loop (`src/telemetry/`, `tools/online-scorer/`):** Maps OpenTelemetry spans through `src/telemetry/otel.ts` (`gen_ai.provider.name`, `app.cost_inr` from `contracts/prices.yaml`, zero prompt/response PII) and pushes every feedback click and reviewer decision through `score_online.py` into `candidates.jsonl` and `results/online/` in under one second (`< 60 s` SLA).
- **Local 12 GB GPU Hindi/English Voice Channel (`voice/`):** Runs `faster-whisper-small` (CUDA `float16`) and local Piper ONNX TTS models for read-only cited regulatory Q&A with explicit barge-in interruption under a 2,500 ms latency budget.
- **Zero-Egress Static Replay (`out/`):** `pnpm build:replay` compiles a pure static export (`CONTROLROOM_BUILD_TARGET=replay`) driving `?recording=<id>&at=<seq>` playback on `bhaskarjha.dev` with zero off-origin network requests (`connect-src 'self'`).

---

## Quick Start

### Prerequisites

- Node.js 25+ and `pnpm` 11
- Python 3.13 and `uv`
- PostgreSQL 17+ (or Docker Compose)
- Optional local NVIDIA GPU for CUDA voice evaluation (`voice/eval_voice.py`)

### Install & Verify

```bash
pnpm install --frozen-lockfile
uv sync --python 3.13 --extra dev --extra voice
pnpm db:migrate && pnpm db:seed
pnpm exec tsc --noEmit
pnpm exec biome check .
pnpm exec vitest run
uv run pytest
```

### Run Evaluators & Evidence Compiler

```bash
node scripts/task.mjs eval --suite=contracts
node scripts/task.mjs eval --suite=fidelity
node scripts/task.mjs eval --suite=e2e
node scripts/task.mjs eval --suite=replay
node scripts/task.mjs eval --suite=freshness
node scripts/task.mjs eval --suite=ux
node scripts/task.mjs eval --suite=voice
node scripts/task.mjs eval --suite=lighthouse
node scripts/task.mjs evidence
```

_(On Linux/WSL2/macOS, the equivalent `make setup`, `make test`, `make check`, `make eval SUITE=<name>`, `make demo`, and `make evidence` targets are exposed via `Makefile`.)_

---

## Documentation

- [Product Requirements Document (PRD)](docs/PRD.md)
- [Launch Memo (Ship Decision)](docs/launch-memo.md)
- [Post-Launch Review](docs/post-launch-review.md)
- [System Architecture](docs/architecture.md)
- [ADR 0001: Stack, Dual Build & Voice Decisions](docs/adr/0001-stack-and-build-architecture.md)
- [Security Architecture](docs/SECURITY.md)
- [Failure Analysis](docs/failure-analysis.md)
- [Manual Keyboard & Screen-Reader Checklist](docs/a11y-manual-check.md)
- [Engineering Process](docs/PROCESS.md)
