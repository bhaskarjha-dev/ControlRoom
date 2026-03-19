# ControlRoom Post-Launch Review

**Review Window:** Initial Pilot & Release Verification (2026-03-19)
**Scope:** Post-ship stability, latency behavior, voice accuracy findings, and external practitioner pilot readiness.

---

## 1. Operational Observations Post-Launch

1. **Server-Resident Reattachment & PostgreSQL 18 Persistence:**
   Reloading `/` mid-run cleanly reattached via `?run_id=<id>` and `after=<seq>` with `0` duplicate tool steps (`CR-E2E-FLOWS`), confirming that detaching the upstream Dutybound SSE pump (`src/server/runs.ts`) from browser `AbortSignal` eliminates lost in-flight events while keeping CiteRight (`C3`) disconnect cancellation intact.
2. **Sub-Minute Holdout Online Loop:**
   Direct C2 JSONL ingestion plus synchronous/watched `score_online.py` execution achieved `max = 0.9146 s` (`p95 = 0.4993 s`) across `n = 50` rapid decisions (`CR-AC2-FRESHNESS`), leaving over 59 seconds of headroom under the 60-second operational SLA.
3. **Standalone Deployment Path Discovery:**
   Running Next.js `standalone` builds from `.next/standalone` shifted `process.cwd()`, initially hiding `tools/online-scorer/score_online.py` until `CONTROLROOM_ROOT` multi-path resolution was added in `src/telemetry/c2-writer.ts` and copied into the OCI `Dockerfile`.

---

## 2. Voice Channel Telemetry & Hindi Acronym Gap

- Measured end-to-end GPU latency (`p50 = 1,257.37 ms`, `p95 = 1,669.15 ms`) remained well inside the `2,500 ms` stated budget across all `24` trials (`CR-AC9-VOICE`).
- **Action Item 1 (Hindi STT Accuracy):** Because Hindi task success (`75.0%`, `9/12`, Wilson CI `[0.4677, 0.9111]`) trails English (`100%`, `12/12`), benchmark `faster-whisper-large-v3-turbo` (`int8` quantization on the 12 GB Ada GPU) or an Indic ASR adapter with an acronym normalization lexicon before expanding Hindi voice coverage.
- **Action Item 2 (Barge-In Audio Buffering):** In browser playback tests, cancelling `<audio>` together with `POST /v1/voice/interrupt/{session_id}` stops synthesis cleanly; adding WebSocket chunked TTS streaming will reduce perceived barge-in delay on multi-paragraph answers.

---

## 3. Next Pilot Gate (External Practitioners)

No synthetic timing or simulated reviewer disagreement values have been recorded. Next phase onboarding will capture live session review duration per ticket and inter-reviewer agreement from external compliance reviewers under `results/outside-reviewers/` without altering the automated pipeline.
