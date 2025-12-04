# ControlRoom Deployment & Environment Contract (C7)

ControlRoom runs as a single non-root OCI image (`standalone` mode) or as a zero-egress static export (`replay` mode).

## Runtime Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `3000` | HTTP server port |
| `HOSTNAME` | No | `0.0.0.0` | Bind address for standalone server |
| `CONTROLROOM_BUILD_TARGET` | No | `live` | `live` for Next.js standalone server; `replay` for static export (`out/`) |
| `DATABASE_URL` | Live mode | (unset) | PostgreSQL 17+ connection string (sessions, runs, run_events, approvals, audit_log) |
| `AUTH_SECRET` | Live mode | (unset) | Secret reference for Auth.js / encrypted `HttpOnly` session cookies |
| `OIDC_ISSUER_URL` | Live mode | `http://127.0.0.1:8010/oidc` | OIDC / JWKS issuer endpoint for 2-user PKCE sign-in |
| `OIDC_CLIENT_ID` | No | `controlroom-desk` | OIDC client identifier |
| `DUTYBOUND_URL` | No | `http://127.0.0.1:8010` | C4 Agent Run and Approval API base URL |
| `CITERIGHT_URL` | No | `http://127.0.0.1:8010` | C3 Retrieval and Answer API base URL |
| `VOICE_SERVICE_URL` | No | `http://127.0.0.1:8020` | Read-only Hindi/English local GPU voice service URL |
| `CONTROLROOM_DATA_DIR` | No | `./var` | Atomic C2 JSONL feedback/telemetry and local C6 trace directory |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | No | (unset) | Optional OTLP/HTTP collector endpoint for C6 spans |
| `HOLDOUT_ONLINE_CMD` | No | Built-in scorer | External Holdout online scoring CLI override |

## Health Probes

- `GET /healthz`: Liveness probe returning HTTP 200 `{ "status": "ok" }`.
- `GET /readyz`: Readiness probe checking PostgreSQL connectivity and upstream availability.

## Graceful Shutdown

On `SIGTERM`, the server stops accepting new connections, signals active SSE stream proxies to flush terminal events, closes database pools cleanly, and exits with code `0`.
