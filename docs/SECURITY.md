# ControlRoom Security Architecture

## 1. Threat Model & Trust Boundaries

| Boundary                             | Control Enforced                                                                                                                                                             | Verification                                                     |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Browser to Next.js BFF**           | `HttpOnly`, `SameSite=Lax` signed session cookie (`cr_session`); `assertSameOrigin` check on all mutating `POST`/`DELETE` routes                                             | `src/auth/session.ts`, `src/auth/forward.ts`                     |
| **Next.js BFF to CiteRight (C3)**    | Caller's own audience-bound RS256 JWT (`aud=mcp://citeright`) forwarded per request; server never reads `tenant_id` or `groups` from request JSON body                       | Two-user isolation tests (`user_a` vs `user_b`)                  |
| **Next.js BFF to Dutybound (C4)**    | Approval mutations require verified `dutybound:approve` scope, matching `action_hash`, and unexpired `expires_at`; cross-tenant calls fail closed (`403`)                    | `tests/python/test_mock_and_scorer.py`, `tests/e2e/desk.spec.ts` |
| **Voice Channel (Read-Only)**        | `/api/voice/*` forwards strictly `citerightToken` (`citeright:read`) and sets `x-controlroom-read-only: true`; voice endpoints never access write tools                      | `src/app/api/voice/[...path]/route.ts`                           |
| **C6 Telemetry & C2 Feedback**       | Allowlisted attribute scrubber strips `prompt`, `completion`, `messages`, `quote`, `authorization`, `cookie`, and `token`; `feedback.jsonl` stores IDs and reason codes only | `src/telemetry/otel.ts`, `tests/contracts/contracts.test.ts`     |
| **Static Replay (`bhaskarjha.dev`)** | Strict CSP (`default-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'`); zero API routes, zero secrets, zero off-origin network egress              | `public/_headers`, `tests/e2e/replay.spec.ts`                    |
| **OCI Runtime (C7)**                 | Multi-stage Dockerfile running standalone Next.js server as non-root `nextjs` (`UID 1001`) with `/healthz` and `/readyz` probes                                              | `Dockerfile`                                                     |

## 2. Two-User Access Isolation (`user_a` vs `user_b`)

- **`user_a` (`tenant_a`):** Bank compliance officer holding `bank_compliance` and `approvers` groups plus `dutybound:approve` and `citeright:read` scopes. Can query `tenant_a` internal control documents and execute approval decisions on `tenant_a` runs.
- **`user_b` (`tenant_b`):** Stockbroker analyst holding `broker_desk` group and `citeright:read` scope only. Cannot read `tenant_a` internal control documents (`TENANT-A-BANK-MEMO-2026`) and receives HTTP `403 Forbidden` if attempting to decide any approval request.

## 3. Secret & Hygiene Controls

- Runtime credentials (`DATABASE_URL`, `AUTH_SECRET`, optional provider keys) are injected solely through environment variables listed in `contracts/deploy.md`.
- `.gitignore` excludes `.env*`, `var/`, `.venv/`, `node_modules/`, and large model weights.
