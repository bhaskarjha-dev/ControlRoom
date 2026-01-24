# ADR 0001: Stack, Dual-Build Isolation, Contract Codegen, and Local Voice Architecture

**Status:** Accepted
**Date:** 2026-01-24
**Context:** Stage 1 architectural decisions and empirical spikes (S1 to S4) for ControlRoom.

---

## 1. Decisions & Empirical Spike Findings

### S1: TypeScript 7 Native Compiler & Contract Codegen

- **Pinned stack:** Node `v25.3.0`, `pnpm 11.4.0`, Next.js `16.4.6` (App Router, Turbopack), React `19.3.1`, TypeScript `7.0.2` (native `tsc`), Biome `2.6.9`, Tailwind CSS `4.3.5`, Zod `4.6.7`, `@ai-sdk/react 4.0.189`, `ai 7.0.184`.
- **Empirical finding:** `openapi-typescript@7.13.0` failed at runtime under `typescript@7.0.2` because the native TypeScript 7 compiler omits the legacy JavaScript `ts.factory.createKeywordTypeNode` compiler AST API.
- **Decision:** Replace `openapi-typescript` AST generation with a deterministic pure-Node OpenAPI 3.1 + JSON Schema Draft 2020-12 emitter (`scripts/gen-contracts.mjs`) generating `src/contracts/generated.ts` and updating `contracts/checksums.txt`. Wire client hooks via `@ai-sdk/react` `useChat` implementing custom `ChatTransport<ControlRoomUIMessage>` adapters (`LiveChatTransport`, `ReplayChatTransport`) over ControlRoom's strict Zod `RunEvent` SSE union in `src/translate/`.
- **Revisit trigger:** Upstream `openapi-typescript` release supporting TypeScript 7 without `ts.factory`.

### S2: Server-Resident Persistence & Sub-Minute Online Scoring

- **Empirical finding:** Local PostgreSQL `18.1` runs cleanly via user-owned cluster (`var/pgdata` on port `55542`) alongside production `DATABASE_URL` support in C7 OCI deployments.
- **Decision:** Persist review sessions, runs, sequence-indexed `run_events`, approvals, and immutable `audit_log` rows in PostgreSQL (`migrations/001_initial.sql`). Forward every reviewer decision and feedback click to atomic C2 JSONL (`feedback.jsonl`, `ux_telemetry.jsonl`) and invoke `tools/online-scorer/score_online.py` directly or on a 2-second watch loop so cases land in `candidates.jsonl` and `results.json` well below the 60-second gate.

### S3: Single-Codebase Dual Build (`standalone` OCI vs `output: "export"` Replay)

- **Empirical finding:** Next.js 16.4.6 builds `standalone` cleanly in ~3s. When `CONTROLROOM_BUILD_TARGET=replay`, `output: "export"` rejects server-only API/DB/auth route handlers if left inside `src/app/` during the static pass.
- **Decision:** `scripts/build-replay.mjs` stages `src/`, `public/`, `contracts/`, and `recordings/v1/` into an isolated temporary build workspace (`var/replay-stage`), strips server-only folders (`src/app/api`, `src/app/healthz`, `src/app/readyz`, `src/server`, `src/db`, `src/auth`), builds a zero-egress static export cleanly to `out/`, and cleans up the staging folder. This preserves a single shared UI codebase with zero component duplication.
- **Revisit trigger:** If replay pages diverge structurally from live desk views, split into a `pnpm` monorepo (`packages/ui`, `apps/live`, `apps/replay`).

### S4: Local Hindi & English Voice Pipeline on RTX 3500 Ada 12 GB

- **Empirical finding:** On Windows with `ctranslate2==4.9.1` and `faster-whisper==1.2.1`, CUDA execution initially failed with missing `cublas64_12.dll` until `nvidia-cublas-cu12==12.9.2.10` and `nvidia-cudnn-cu12==9.9.0.52` `bin/` paths were prepended to `PATH` and `os.add_dll_directory`. After resolution, `faster-whisper-small` (`float16`, CUDA RTX 3500 Ada 12 GB) transcribed audio in **0.515 s** inference latency.
- **Decision:** Run bilingual Hindi/English STT locally via `faster-whisper` (`small`, CUDA `float16`) and local open TTS via `piper-tts` / `kokoro-onnx` ONNX models stored outside git (`var/voice-models/`), enforcing a stated **<= 2.5 s** end-to-end turn budget (STT + read-only CiteRight retrieval + TTS synthesis) and explicit mid-playback barge-in cancellation.

### Privacy & Independence Guarantees

- Zero external tracing SaaS, zero LLM proxy wrappers, zero process-control frameworks outside test benchmarks, and strict exclusion of private planning folders via both `.gitignore` and `.git/info/exclude`.
