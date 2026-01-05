from __future__ import annotations

import argparse
import json
import math
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import jsonschema

ROOT_DIR = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT_DIR / "contracts" / "c2-eval.schema.json"


def _wilson_ci(successes: int, total: int, z: float = 1.959963984540054) -> tuple[float, float, float]:
    if total <= 0:
        return 0.0, 0.0, 0.0
    p = successes / total
    denom = 1.0 + (z * z) / total
    center = (p + (z * z) / (2.0 * total)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * total)) / total)) / denom
    return round(p, 4), round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)


def _quantile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * q
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return round(ordered[lo], 2)
    frac = idx - lo
    return round(ordered[lo] * (1.0 - frac) + ordered[hi] * frac, 2)


def _git_short_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"], cwd=ROOT_DIR, stderr=subprocess.DEVNULL
        )
        sha = out.decode("utf-8").strip()
        return sha or "0000000"
    except Exception:
        return "0000000"


def _load_schema() -> dict[str, Any]:
    with SCHEMA_PATH.open("r", encoding="utf-8") as fh:
        data: dict[str, Any] = json.load(fh)
    return data


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            s = line.strip()
            if s:
                rows.append(json.loads(s))
    return rows


def score_once(data_dir: Path, results_dir: Path) -> Path | None:
    schema = _load_schema()
    defs = schema["$defs"]
    fb_validator = jsonschema.Draft202012Validator(
        {"$ref": "#/$defs/FeedbackRecord", "$defs": defs}
    )
    ux_validator = jsonschema.Draft202012Validator(
        {"$ref": "#/$defs/UxTelemetryRecord", "$defs": defs}
    )
    cand_validator = jsonschema.Draft202012Validator(
        {"$ref": "#/$defs/CandidateCase", "$defs": defs}
    )
    res_validator = jsonschema.Draft202012Validator(
        {"$ref": "#/$defs/ResultsFile", "$defs": defs}
    )

    c2_dir = data_dir / "c2"
    c2_dir.mkdir(parents=True, exist_ok=True)
    feedback_path = c2_dir / "feedback.jsonl"
    ux_path = c2_dir / "ux_telemetry.jsonl"
    candidates_path = c2_dir / "candidates.jsonl"

    feedback_rows = _read_jsonl(feedback_path)
    ux_rows = _read_jsonl(ux_path)
    existing_candidates = _read_jsonl(candidates_path)
    seen_sources = {c["metadata"]["source"] for c in existing_candidates}

    valid_feedback: list[dict[str, Any]] = []
    for row in feedback_rows:
        fb_validator.validate(row)
        valid_feedback.append(row)

    valid_ux: list[dict[str, Any]] = []
    for row in ux_rows:
        ux_validator.validate(row)
        valid_ux.append(row)

    new_candidates: list[dict[str, Any]] = []
    for fb in valid_feedback:
        source_key = f"feedback:{fb['feedback_id']}"
        if source_key in seen_sources:
            continue
        case = {
            "id": f"case_{fb['feedback_id']}",
            "input": {
                "run_id": fb["run_id"],
                "seq": int(fb["seq"]),
                "trace_id": fb["trace_id"],
            },
            "target": None,
            "metadata": {
                "split": "candidate",
                "suite_kind": "online",
                "source": source_key,
                "failure_class": fb["reason_code"],
                "tags": ["online_feedback", f"tenant:{fb['tenant_id']}", f"rating:{fb['rating']}"],
            },
        }
        cand_validator.validate(case)
        new_candidates.append(case)
        seen_sources.add(source_key)

    if new_candidates:
        with candidates_path.open("a", encoding="utf-8") as fh:
            for cand in new_candidates:
                fh.write(json.dumps(cand) + "\n")

    up_count = sum(1 for fb in valid_feedback if fb["rating"] == "up")
    approval_rate, ci_lo, ci_hi = _wilson_ci(up_count, len(valid_feedback))
    ttft_vals = [float(r["ttft_ms"]) for r in valid_ux if r.get("ttft_ms") is not None]
    approval_rt_vals = [
        float(r["approval_round_trip_ms"])
        for r in valid_ux
        if r.get("approval_round_trip_ms") is not None
    ]

    date_str = datetime.now(UTC).strftime("%Y-%m-%d")
    sha = _git_short_sha()
    out_folder = results_dir / "online" / f"{date_str}-{sha}"
    out_folder.mkdir(parents=True, exist_ok=True)
    out_file = out_folder / "results.json"

    payload: dict[str, Any] = {
        "schema_version": "1.0.0",
        "suite": "online",
        "suite_kind": "online",
        "dataset_version": "c2-online-v1",
        "commit_sha": sha,
        "timestamp": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "hardware": "local-cpu",
        "processed_feedback_ids": [fb["feedback_id"] for fb in valid_feedback],
        "metrics": [
            {
                "name": "positive_feedback_rate",
                "value": approval_rate,
                "ci_low": ci_lo,
                "ci_high": ci_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": len(valid_feedback),
                "seeds": [],
            },
            {
                "name": "candidate_cases_total",
                "value": float(len(existing_candidates) + len(new_candidates)),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(valid_feedback),
                "seeds": [],
            },
            {
                "name": "ttft_p95_ms",
                "value": _quantile(ttft_vals, 0.95),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(ttft_vals),
                "seeds": [],
            },
            {
                "name": "approval_round_trip_p95_ms",
                "value": _quantile(approval_rt_vals, 0.95),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(approval_rt_vals),
                "seeds": [],
            },
        ],
    }
    res_validator.validate(payload)

    tmp_file = out_file.with_suffix(".json.tmp")
    tmp_file.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8", newline="\n")
    tmp_file.replace(out_file)

    latest_file = results_dir / "online" / "latest.json"
    latest_tmp = latest_file.with_suffix(".json.tmp")
    latest_tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8", newline="\n")
    latest_tmp.replace(latest_file)
    return out_file


def main() -> None:
    parser = argparse.ArgumentParser(description="ControlRoom C2 Holdout online batch scorer")
    parser.add_argument("--data-dir", type=Path, default=ROOT_DIR / "var")
    parser.add_argument("--results-dir", type=Path, default=ROOT_DIR / "results")
    parser.add_argument("--watch-interval", type=float, default=0.0)
    args = parser.parse_args()

    out = score_once(args.data_dir, args.results_dir)
    if out:
        print(f"Scored C2 online records -> {out}")

    if args.watch_interval > 0:
        while True:
            time.sleep(args.watch_interval)
            score_once(args.data_dir, args.results_dir)


if __name__ == "__main__":
    main()
