# ControlRoom Launch Memo (Ship Decision)

**Date:** 2026-03-11
**Decision:** **SHIP (Internal Pilot & Public Static Replay Ready)**
**Scope:** Reviewer Console (`/`), Approval Queue (`/approvals`), Allowlisted C6 Trace Viewer (`/traces`), Holdout Evaluation Dashboard (`/evals`), Static Replay (`out/`), and Read-Only Hindi/English Voice Channel (`/voice`).

---

## 1. Executive Summary

All automated quality, security, latency, and accessibility release gates defined in [docs/PRD.md](PRD.md) pass on live PostgreSQL 18 + local FastAPI C3/C4/OIDC backends and on the local NVIDIA RTX 3500 Ada 12 GB GPU. **Recommendation: Ship** for internal compliance pilot and static replay hosting on `bhaskarjha.dev`, while keeping external practitioner metrics (`CR-AC7-OUTSIDE-REVIEWERS`) explicitly withheld until live external sessions occur.

---

## 2. Evaluation Scorecard (Grounded in `evidence.json`)

| Gate                                  | Evidence ID                          | Measured Result                                                                                                                                                                | Target                                          | Status             |
| ------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------ |
| **Contract & Stream Fidelity**        | `CR-AC4-FIDELITY`, `CR-C6-CONTRACTS` | `1,000` property fuzz runs passed; `0` duplicate/lost events across `after=<seq>`; `3/3` schema suites green; `0` `any` types at contract seams                                | `100%` valid; `0` duplicates                    | **PASS**           |
| **End-to-End Flows & 2-User Auth**    | `CR-E2E-FLOWS`                       | `5/5` Playwright suites green (`streaming`, `approve` + `user_a`/`user_b` ACL isolation, `interrupt`, `reattach`, `axe-core`); `0` cross-tenant leaks                          | `100%` pass; `0` leaks                          | **PASS**           |
| **Holdout Online Capture (`< 60 s`)** | `CR-AC2-FRESHNESS`                   | `n = 50` feedback decisions scored; `p50 = 0.0092 s`, `p95 = 0.4993 s`, `max = 0.9146 s`, `0` items `>= 60 s`                                                                  | `max < 60.0 s`                                  | **PASS**           |
| **C6 Trace Viewer & UX Telemetry**    | `CR-AC5-UX-TRACES`                   | `ttft_p95 = 265 ms`, `152` spans captured via pinned C6 module, `0` PII attributes exposed                                                                                     | `0` PII; valid `gen_ai.provider.name`           | **PASS**           |
| **Accessibility (Auto + Manual)**     | `CR-A11Y-LIGHTHOUSE`                 | Lighthouse `100/100` across all `6` desktop/mobile states; `0` serious/critical axe violations; manual checklist verified in [docs/a11y-manual-check.md](a11y-manual-check.md) | `>= 90`; `0` serious/critical                   | **PASS**           |
| **Hindi/English Voice (`12 GB Ada`)** | `CR-AC9-VOICE`                       | `100%` EN (`12/12`), `75.0%` HI (`9/12`), `87.5%` `pass^3`, `100%` interruption stop (`4/4`), `p95 = 1,669.15 ms` (`100% <= 2,500 ms` budget)                                  | `<= 2,500 ms` budget; measured EN/HI + `pass^k` | **PASS**           |
| **Static Replay Isolation**           | `CR-STATIC-REPLAY`                   | `0` off-origin requests across `?recording=dutybound-approval&at=4` and approval branch playback                                                                               | `0` off-origin requests                         | **PASS**           |
| **Outside Reviewers (Layer 2)**       | `CR-AC7-OUTSIDE-REVIEWERS`           | `withheld` (awaiting external practitioner sessions; never simulated)                                                                                                          | Isolated until real                             | **HELD FOR PILOT** |

---

## 3. Known Limitations & Mitigations

1. **Hindi Acronym STT Recognition (`75.0%` HI vs `100%` EN):** `faster-whisper-small` (`float16` CUDA) occasionally transliterates spoken English acronyms inside Hindi queries (`LODR`, `DLG`) into phonetic Devanagari strings, causing 3 of 12 Hindi trials to miss exact keyword recall. Bilingual acronym aliases were expanded in retrieval; upgrading to `large-v3-turbo` or an Indic-tuned ASR head is tracked as the first post-launch improvement.
2. **External Reviewer Metrics Withheld:** Live external practitioner session duration and inter-rater disagreement rate will be populated under `results/outside-reviewers/` only once human compliance officers complete pilot reviews.

---

## 4. Sign-Off Checklist

- [x] `make check`, `make test`, and all `make eval` suites pass against PostgreSQL 18 and local C3/C4/OIDC backends.
- [x] `evidence.json` validated against `contracts/c8-evidence.schema.json`.
- [x] `out/` static bundle verified zero-egress for `bhaskarjha.dev`.
- [x] Operational runbook and rollback path documented (`CONTROLROOM_BUILD_TARGET=replay` fallback remains unaffected if live APIs degrade).
