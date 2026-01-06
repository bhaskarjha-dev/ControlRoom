import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getPool } from "../db/client";
import {
  type FeedbackRecord,
  FeedbackRecordSchema,
  type UxTelemetryRecord,
  UxTelemetryRecordSchema,
} from "../translate/schema";
import { recordC6Span } from "./otel";

export function getDataDir(): string {
  return process.env.CONTROLROOM_DATA_DIR ?? resolve(process.cwd(), "var");
}

function ensureC2Dir(): string {
  const c2Dir = join(getDataDir(), "c2");
  mkdirSync(c2Dir, { recursive: true });
  return c2Dir;
}

export async function ingestFeedbackRecord(raw: unknown): Promise<FeedbackRecord> {
  const record = FeedbackRecordSchema.parse(raw);
  const c2Dir = ensureC2Dir();
  appendFileSync(join(c2Dir, "feedback.jsonl"), `${JSON.stringify(record)}\n`, "utf8");

  try {
    await getPool().query(
      `INSERT INTO feedback_records (feedback_id, run_id, seq, trace_id, backend, target_kind, approval_id, rating, reason_code, tenant_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)
       ON CONFLICT (feedback_id) DO NOTHING`,
      [
        record.feedback_id,
        record.run_id,
        record.seq,
        record.trace_id,
        record.backend,
        record.target_kind,
        record.approval_id,
        record.rating,
        record.reason_code,
        record.tenant_id,
        record.created_at,
      ],
    );
  } catch {
    // Allow standalone C2 ingestion even when running without a live Postgres daemon.
  }

  recordC6Span({
    trace_id: record.trace_id,
    span_id: record.feedback_id
      .replace(/[^0-9a-f]/gi, "")
      .padEnd(16, "a")
      .slice(0, 16),
    parent_span_id: null,
    name: "controlroom.feedback.submit",
    start_time: record.created_at,
    end_time: record.created_at,
    duration_ms: 1,
    status: "OK",
    attributes: {
      "gen_ai.provider.name": "controlroom",
      "gen_ai.operation.name": "feedback",
      "gen_ai.request.model": "reviewer-desk",
      "gen_ai.response.model": "reviewer-desk",
      "gen_ai.usage.input_tokens": 0,
      "gen_ai.usage.cached_tokens": 0,
      "gen_ai.usage.output_tokens": 0,
      "app.cost_usd": 0,
      "app.cost_inr": 0,
      "app.tenant": record.tenant_id,
      "app.run_id": record.run_id,
      "app.feedback.rating": record.rating,
      "app.feedback.reason_code": record.reason_code,
    },
  });

  return record;
}

export async function ingestUxTelemetryRecord(raw: unknown): Promise<UxTelemetryRecord> {
  const record = UxTelemetryRecordSchema.parse(raw);
  const c2Dir = ensureC2Dir();
  appendFileSync(join(c2Dir, "ux_telemetry.jsonl"), `${JSON.stringify(record)}\n`, "utf8");

  try {
    await getPool().query(
      `INSERT INTO ux_telemetry (run_id, trace_id, suite_target, ttft_ms, ttfs_ms, stop_latency_ms, approval_round_trip_ms, stream_errors, reconnects, terminal_state, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)`,
      [
        record.run_id,
        record.trace_id,
        record.suite_target,
        record.ttft_ms,
        record.ttfs_ms,
        record.stop_latency_ms,
        record.approval_round_trip_ms,
        record.stream_errors,
        record.reconnects,
        record.terminal_state,
        record.created_at,
      ],
    );
  } catch {
    // Allow standalone C2 ingestion.
  }
  return record;
}

export function triggerOnlineScoring(): Promise<void> {
  const candidates = [
    process.env.CONTROLROOM_ROOT,
    process.cwd(),
    resolve(process.cwd(), "..", ".."),
  ].filter((p): p is string => Boolean(p));
  const root =
    candidates.find((dir) => existsSync(join(dir, "tools", "online-scorer", "score_online.py"))) ??
    process.cwd();

  const dataDir = getDataDir();
  const resultsDir = process.env.CONTROLROOM_RESULTS_DIR ?? join(root, "results");
  const customCmd = process.env.HOLDOUT_ONLINE_CMD;
  const venvPython =
    process.platform === "win32"
      ? join(root, ".venv", "Scripts", "python.exe")
      : join(root, ".venv", "bin", "python");
  const pythonBin = existsSync(venvPython) ? venvPython : "python";
  const scorerScript = join(root, "tools", "online-scorer", "score_online.py");

  return new Promise((resolvePromise) => {
    const child = customCmd
      ? spawn(customCmd, [], { shell: true, cwd: root, stdio: "ignore" })
      : spawn(pythonBin, [scorerScript, "--data-dir", dataDir, "--results-dir", resultsDir], {
          cwd: root,
          stdio: "inherit",
        });
    child.on("close", () => resolvePromise());
    child.on("error", (err) => {
      console.error("Failed to run online scorer:", err);
      resolvePromise();
    });
  });
}
