# Engineering Methodology & Verification Process

ControlRoom is built using a spec-first and test-first workflow anchored by explicit contract schemas, architectural decision records (`docs/adr/`), property-based stream invariants, and automated Playwright/Lighthouse CI gates.

---

## 1. Workflow Discipline

1. **Contract-First Boundaries:** All cross-service interfaces (C2 evaluation JSONL/JSON, C3 OpenAPI 3.1, C4 Dutybound RunEvent/Approval JSON Schema, C5 `prices.yaml`, C6 OpenTelemetry conventions, C7 OCI runtime, C8 `evidence.json`) are locked under `contracts/` and checksummed before UI or backend code consumes them.
2. **Test-First Verification:** Stream projection (`src/translate/`), monotonic `seq` deduplication, `after=<seq>` reattachment, citation span alignment, and two-user ACL isolation have unit, `fast-check` property (`>= 1,000` generated traces), and FastAPI integration tests executed prior to UI sign-off.
3. **Empirical Spikes & ADRs:** Stack and build decisions (TypeScript 7 codegen replacement, dual-build static export isolation, PostgreSQL 18 session persistence, and RTX 3500 Ada CUDA voice configuration) are recorded with measured findings and revisit triggers in `docs/adr/`.

## 2. Core Hand-Owned Seams

The architectural boundaries below require direct design ownership and zero opaque framework coupling:

- `src/translate/schema.ts`, `src/translate/projector.ts`, `src/translate/sse.ts`: Pure Zod `RunEvent` union, monotonic `seq` reducer, incremental SSE parser, and `@ai-sdk/react` `UIMessageChunk` mapper.
- `src/replay/transport.ts`: Zero-egress `ChatTransport` adapter powering deterministic `?recording=<id>&at=<seq>` playback.
- `src/auth/forward.ts`: Per-user audience-bound CiteRight JWT forwarding and origin guard.
- `src/telemetry/otel.ts`: Single pinned C6 OpenTelemetry GenAI attribute mapper (`gen_ai.provider.name`) and strict zero-PII scrubber.
- `src/server/runs.ts`: Detached server-resident Dutybound SSE pump persisting events to PostgreSQL 18 so browser disconnects never lose run progress.

## 3. Reproducible Verification Gates

- `make test`: Runs Vitest unit/property/contract tests and Pytest backend/scorer suites.
- `make check`: Runs Biome, strict TypeScript 7 `tsc --noEmit`, Ruff, Vitest, Pytest, Playwright E2E (`streaming`, `interrupt`, `approve`, `reattach`, `a11y`), and zero-egress static replay verification.
- `make eval SUITE=<name>`: Executes and records `contracts`, `fidelity`, `e2e`, `replay`, `freshness`, `ux`, `voice`, and `lighthouse` JSON artifacts into `results/`.
- `make evidence`: Compiles schema-validated `evidence.json` and updates the top evidence summary in `README.md`.

## 4. Manual Review Checkpoints

Automated `@axe-core/playwright` and Lighthouse checks are paired with the manual keyboard and screen-reader verification checklist in [docs/a11y-manual-check.md](a11y-manual-check.md). External practitioner usability metrics remain explicitly isolated in [results/outside-reviewers/README.md](../results/outside-reviewers/README.md) until live external sessions occur.
