import type { RunEvent } from "../translate/schema";
import { getPool } from "./client";

export interface ReviewSessionRow {
  id: string;
  title: string;
  principal_sub: string;
  tenant_id: string;
  backend: "dutybound" | "citeright";
  active_run_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersistedRunRow {
  run_id: string;
  session_id: string | null;
  trace_id: string;
  tenant_id: string;
  principal_sub: string;
  backend: "dutybound" | "citeright";
  query: string;
  state: string;
  last_seq: number;
  a2a_state: string | null;
  as_of: string | null;
  snapshot_tag: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersistedApprovalRow {
  approval_id: string;
  run_id: string;
  tenant_id: string;
  action_hash: string;
  tool_name: string;
  preview_json: Record<string, unknown>;
  citation_json: Record<string, unknown> | null;
  risk: string;
  expires_at: string;
  status: string;
  approver_sub: string | null;
  decision: string | null;
  reason: string | null;
  receipt_jti: string | null;
  decided_at: string | null;
  created_at: string;
}

export async function listSessionsForTenant(tenantId: string): Promise<ReviewSessionRow[]> {
  const res = await getPool().query<ReviewSessionRow>(
    `SELECT id, title, principal_sub, tenant_id, backend, active_run_id, created_at::text, updated_at::text
     FROM review_sessions
     WHERE tenant_id = $1
     ORDER BY updated_at DESC`,
    [tenantId],
  );
  return res.rows;
}

export async function upsertSession(input: {
  id: string;
  title: string;
  principalSub: string;
  tenantId: string;
  backend: "dutybound" | "citeright";
  activeRunId?: string | null;
}): Promise<ReviewSessionRow> {
  const res = await getPool().query<ReviewSessionRow>(
    `INSERT INTO review_sessions (id, title, principal_sub, tenant_id, backend, active_run_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET
       title = EXCLUDED.title,
       backend = EXCLUDED.backend,
       active_run_id = COALESCE(EXCLUDED.active_run_id, review_sessions.active_run_id),
       updated_at = now()
     RETURNING id, title, principal_sub, tenant_id, backend, active_run_id, created_at::text, updated_at::text`,
    [
      input.id,
      input.title,
      input.principalSub,
      input.tenantId,
      input.backend,
      input.activeRunId ?? null,
    ],
  );
  return res.rows[0] as ReviewSessionRow;
}

export async function createRunRecord(input: {
  runId: string;
  sessionId: string | null;
  traceId: string;
  tenantId: string;
  principalSub: string;
  backend: "dutybound" | "citeright";
  query: string;
  state: string;
}): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO runs (run_id, session_id, trace_id, tenant_id, principal_sub, backend, query, state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (run_id) DO NOTHING`,
    [
      input.runId,
      input.sessionId,
      input.traceId,
      input.tenantId,
      input.principalSub,
      input.backend,
      input.query,
      input.state,
    ],
  );
  if (input.sessionId) {
    await pool.query(
      `UPDATE review_sessions SET active_run_id = $1, updated_at = now() WHERE id = $2`,
      [input.runId, input.sessionId],
    );
  }
}

export async function getRunRecord(runId: string): Promise<PersistedRunRow | null> {
  const res = await getPool().query<PersistedRunRow>(
    `SELECT run_id, session_id, trace_id, tenant_id, principal_sub, backend, query, state, last_seq,
            a2a_state, as_of, snapshot_tag, created_at::text, updated_at::text
     FROM runs WHERE run_id = $1`,
    [runId],
  );
  return res.rows[0] ?? null;
}

export async function listRunsForTenant(tenantId: string): Promise<PersistedRunRow[]> {
  const res = await getPool().query<PersistedRunRow>(
    `SELECT run_id, session_id, trace_id, tenant_id, principal_sub, backend, query, state, last_seq,
            a2a_state, as_of, snapshot_tag, created_at::text, updated_at::text
     FROM runs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 30`,
    [tenantId],
  );
  return res.rows;
}

export async function persistRunEvent(event: RunEvent): Promise<void> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO run_events (run_id, seq, event_type, trace_id, payload_json)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     ON CONFLICT (run_id, seq) DO NOTHING`,
    [event.run_id, event.seq, event.type, event.trace_id, JSON.stringify(event)],
  );

  let nextState: string | null = null;
  let a2aState: string | null = null;
  let asOf: string | null = null;
  let snapshotTag: string | null = null;

  if (event.type === "run.started") {
    nextState = "running";
    a2aState = event.payload.a2a_state ?? "working";
    asOf = event.payload.as_of ?? null;
    snapshotTag = event.payload.snapshot_tag ?? null;
  } else if (event.type === "approval.requested") {
    nextState = "awaiting_approval";
    a2aState = event.payload.a2a_state ?? "working";
    await pool.query(
      `INSERT INTO approvals (approval_id, run_id, tenant_id, action_hash, tool_name, preview_json, citation_json, risk, expires_at, status)
       SELECT $1, $2, r.tenant_id, $3, $4, $5::jsonb, $6::jsonb, $7, $8::timestamptz, 'pending'
       FROM runs r WHERE r.run_id = $2
       ON CONFLICT (approval_id) DO NOTHING`,
      [
        event.payload.approval_id,
        event.run_id,
        event.payload.action_hash,
        event.payload.tool_name,
        JSON.stringify(event.payload.preview),
        event.payload.citation ? JSON.stringify(event.payload.citation) : null,
        event.payload.risk,
        event.payload.expires_at,
      ],
    );
  } else if (event.type === "approval.decided") {
    nextState = event.payload.decision === "rejected" ? "rejected" : "running";
    await pool.query(
      `UPDATE approvals
       SET status = $2, decision = $2, approver_sub = $3, reason = $4, receipt_jti = $5, decided_at = now()
       WHERE approval_id = $1`,
      [
        event.payload.approval_id,
        event.payload.decision,
        event.payload.approver_sub,
        event.payload.reason,
        event.payload.receipt_jti ?? null,
      ],
    );
  } else if (event.type === "run.finished") {
    nextState = event.payload.state;
    a2aState =
      event.payload.state === "cancelled"
        ? "canceled"
        : event.payload.state === "rejected"
          ? "rejected"
          : event.payload.state;
  }

  await pool.query(
    `UPDATE runs
     SET last_seq = GREATEST(last_seq, $2),
         state = COALESCE($3, state),
         a2a_state = COALESCE($4, a2a_state),
         as_of = COALESCE($5, as_of),
         snapshot_tag = COALESCE($6, snapshot_tag),
         updated_at = now()
     WHERE run_id = $1`,
    [event.run_id, event.seq, nextState, a2aState, asOf, snapshotTag],
  );
}

export async function getRunEventsAfter(runId: string, afterSeq: number): Promise<RunEvent[]> {
  const res = await getPool().query<{ payload_json: RunEvent }>(
    `SELECT payload_json FROM run_events WHERE run_id = $1 AND seq > $2 ORDER BY seq ASC`,
    [runId, afterSeq],
  );
  return res.rows.map((r) => r.payload_json);
}

export async function listApprovalsForTenant(
  tenantId: string,
  statusFilter = "all",
): Promise<PersistedApprovalRow[]> {
  const pool = getPool();
  if (statusFilter === "all") {
    const res = await pool.query<PersistedApprovalRow>(
      `SELECT approval_id, run_id, tenant_id, action_hash, tool_name, preview_json, citation_json,
              risk, expires_at::text, status, approver_sub, decision, reason, receipt_jti,
              decided_at::text, created_at::text
       FROM approvals WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [tenantId],
    );
    return res.rows;
  }
  const res = await pool.query<PersistedApprovalRow>(
    `SELECT approval_id, run_id, tenant_id, action_hash, tool_name, preview_json, citation_json,
            risk, expires_at::text, status, approver_sub, decision, reason, receipt_jti,
            decided_at::text, created_at::text
     FROM approvals WHERE tenant_id = $1 AND status = $2 ORDER BY created_at DESC`,
    [tenantId, statusFilter],
  );
  return res.rows;
}

export async function appendAuditLog(entry: {
  eventKind: string;
  actorSub: string;
  tenantId: string;
  runId?: string | null;
  approvalId?: string | null;
  traceId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await getPool().query(
    `INSERT INTO audit_log (event_kind, actor_sub, tenant_id, run_id, approval_id, trace_id, metadata_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      entry.eventKind,
      entry.actorSub,
      entry.tenantId,
      entry.runId ?? null,
      entry.approvalId ?? null,
      entry.traceId ?? null,
      JSON.stringify(entry.metadata ?? {}),
    ],
  );
}

export async function listAuditLogsForTenant(tenantId: string): Promise<
  Array<{
    id: number;
    event_kind: string;
    actor_sub: string;
    tenant_id: string;
    run_id: string | null;
    approval_id: string | null;
    trace_id: string | null;
    metadata_json: Record<string, unknown>;
    created_at: string;
  }>
> {
  const res = await getPool().query(
    `SELECT id::int, event_kind, actor_sub, tenant_id, run_id, approval_id, trace_id, metadata_json, created_at::text
     FROM audit_log WHERE tenant_id = $1 ORDER BY id DESC LIMIT 40`,
    [tenantId],
  );
  return res.rows;
}
