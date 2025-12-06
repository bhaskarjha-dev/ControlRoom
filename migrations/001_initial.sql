CREATE TABLE IF NOT EXISTS review_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  principal_sub TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  backend TEXT NOT NULL CHECK (backend IN ('dutybound', 'citeright')),
  active_run_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES review_sessions(id) ON DELETE SET NULL,
  trace_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  principal_sub TEXT NOT NULL,
  backend TEXT NOT NULL CHECK (backend IN ('dutybound', 'citeright')),
  query TEXT NOT NULL,
  state TEXT NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  a2a_state TEXT,
  as_of TEXT,
  snapshot_tag TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS run_events (
  run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE IF NOT EXISTS approvals (
  approval_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  action_hash TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  preview_json JSONB NOT NULL,
  citation_json JSONB,
  risk TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL,
  approver_sub TEXT,
  decision TEXT,
  reason TEXT,
  receipt_jti TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_approvals_tenant_status ON approvals (tenant_id, status);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  event_kind TEXT NOT NULL,
  actor_sub TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  run_id TEXT,
  approval_id TEXT,
  trace_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS feedback_records (
  feedback_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  trace_id TEXT NOT NULL,
  backend TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  approval_id TEXT,
  rating TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ux_telemetry (
  id BIGSERIAL PRIMARY KEY,
  run_id TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  suite_target TEXT NOT NULL,
  ttft_ms DOUBLE PRECISION,
  ttfs_ms DOUBLE PRECISION,
  stop_latency_ms DOUBLE PRECISION,
  approval_round_trip_ms DOUBLE PRECISION,
  stream_errors INTEGER NOT NULL DEFAULT 0,
  reconnects INTEGER NOT NULL DEFAULT 0,
  terminal_state TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
