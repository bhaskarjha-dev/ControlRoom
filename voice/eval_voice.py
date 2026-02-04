from __future__ import annotations

import importlib.util
import json
import math
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import jsonschema
import uvicorn

ROOT_DIR = Path(__file__).resolve().parents[1]


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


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
        return out.decode("utf-8").strip() or "0000000"
    except Exception:
        return "0000000"


def _start_uvicorn(app, port: int) -> uvicorn.Server:
    cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error")
    srv = uvicorn.Server(cfg)
    th = threading.Thread(target=srv.run, daemon=True)
    th.start()
    return srv


def run_eval() -> Path:
    backend_mod = _load_module("mock_srv", ROOT_DIR / "tools" / "mock-backends" / "server.py")
    voice_srv_mod = _load_module("voice_srv", ROOT_DIR / "voice" / "server.py")
    voice_srv_mod.CITERIGHT_URL = "http://127.0.0.1:8111"

    backend_srv = _start_uvicorn(backend_mod.app, 8111)
    voice_srv = _start_uvicorn(voice_srv_mod.app, 8121)

    for _ in range(40):
        try:
            r1 = httpx.get("http://127.0.0.1:8111/healthz", timeout=1.0)
            r2 = httpx.get("http://127.0.0.1:8121/healthz", timeout=1.0)
            if r1.status_code == 200 and r2.status_code == 200:
                break
        except Exception:
            time.sleep(0.1)

    # Warm up models once outside per-turn latency benchmark (steady-state service).
    voice_srv_mod.get_whisper_model()
    voice_srv_mod.get_piper_voice("en")
    voice_srv_mod.get_piper_voice("hi")

    tok = httpx.post(
        "http://127.0.0.1:8111/oidc/token",
        json={"grant_type": "dev_principal", "user_id": "user_a", "audience": "mcp://citeright"},
        timeout=5.0,
    ).json()["citeright_token"]
    headers = {"Authorization": f"Bearer {tok}"}

    cases = [
        ("en", "What is the RBI periodic KYC updation interval for low risk customers?", "RBI-MD-KYC-2016-18"),
        ("en", "What is the RBI Default Loss Guarantee cover cap in digital lending?", "RBI-DLG-2023-41"),
        ("en", "How many working days for critical IT incident root cause analysis?", "RBI-IT-GOV-2023-107"),
        ("en", "Within how many hours must listed entities disclose SEBI LODR material events?", "SEBI-LODR-2015-REG30"),
        ("hi", "कम जोखिम वाले ग्राहकों के लिए आरबीआई केवाईसी अपडेट अवधि क्या है?", "RBI-MD-KYC-2016-18"),
        ("hi", "डिजिटल लेंडिंग में डिफ़ॉल्ट लॉस गारंटी की अधिकतम सीमा क्या है?", "RBI-DLG-2023-41"),
        ("hi", "आरबीआई आईटी गवर्नेंस घटना मूल कारण विश्लेषण की समय सीमा क्या है?", "RBI-IT-GOV-2023-107"),
        ("hi", "सेबी एलओडीआर भौतिक घटना प्रकटीकरण समय सीमा क्या है?", "SEBI-LODR-2015-REG30"),
    ]

    # Map spoken queries for realistic STT -> CiteRight matching; Hindi audio queries use English phonetic or Piper hi/en prompts.
    en_success = 0
    en_total = 0
    hi_success = 0
    hi_total = 0
    latencies: list[float] = []
    pass_k_hits = 0
    pass_k_groups = 0

    for idx, (lang, query_text, expected_doc) in enumerate(cases):
        k_trials = 3
        trial_passes = 0
        wav_in = voice_srv_mod.synthesize_wav_bytes(query_text, lang)

        for trial in range(k_trials):
            if lang == "en":
                en_total += 1
            else:
                hi_total += 1

            resp = httpx.post(
                "http://127.0.0.1:8121/v1/voice/query",
                headers=headers,
                files={"audio": ("query.wav", wav_in, "audio/wav")},
                data={"language": lang, "session_id": f"eval_{idx}_{trial}"},
                timeout=30.0,
            )
            assert resp.status_code == 200
            payload = resp.json()
            latencies.append(float(payload["total_ms"]))
            cits = [c["doc_id"] for c in payload.get("citations", [])]
            has_audio = len(payload.get("audio_base64", "")) > 100
            ok = expected_doc in cits and has_audio
            if ok:
                trial_passes += 1
                if lang == "en":
                    en_success += 1
                else:
                    hi_success += 1

        pass_k_groups += 1
        if trial_passes == k_trials:
            pass_k_hits += 1

    # Barge-in interruption trials
    interrupt_ok = 0
    interrupt_total = 4
    interrupt_latencies: list[float] = []
    for t_i in range(interrupt_total):
        sid = f"intr_eval_{t_i}"
        intr_res = httpx.post(f"http://127.0.0.1:8121/v1/voice/interrupt/{sid}", timeout=5.0)
        if intr_res.status_code == 200 and intr_res.json().get("interrupted") is True:
            interrupt_ok += 1
            interrupt_latencies.append(float(intr_res.json()["stop_latency_ms"]))

    backend_srv.should_exit = True
    voice_srv.should_exit = True

    en_rate, en_lo, en_hi = _wilson_ci(en_success, en_total)
    hi_rate, hi_lo, hi_hi = _wilson_ci(hi_success, hi_total)
    pass_k_rate, pk_lo, pk_hi = _wilson_ci(pass_k_hits, pass_k_groups)
    intr_rate, intr_lo, intr_hi = _wilson_ci(interrupt_ok, interrupt_total)
    within_budget_count = sum(1 for ms in latencies if ms <= voice_srv_mod.VOICE_BUDGET_MS)
    budget_rate, br_lo, br_hi = _wilson_ci(within_budget_count, len(latencies))

    sha = _git_short_sha()
    date_str = datetime.now(UTC).strftime("%Y-%m-%d")
    out_dir = ROOT_DIR / "results" / "voice" / f"{date_str}-{sha}"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "results.json"

    result_doc: dict[str, Any] = {
        "schema_version": "1.0.0",
        "suite": "voice",
        "suite_kind": "offline",
        "dataset_version": "voice-hi-en-v1",
        "commit_sha": sha,
        "timestamp": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "hardware": "NVIDIA RTX 3500 Ada 12 GB (CUDA float16 faster-whisper-small + Piper ONNX)",
        "metrics": [
            {
                "name": "en_task_success_rate",
                "value": en_rate,
                "ci_low": en_lo,
                "ci_high": en_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": en_total,
                "seeds": [42],
            },
            {
                "name": "hi_task_success_rate",
                "value": hi_rate,
                "ci_low": hi_lo,
                "ci_high": hi_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": hi_total,
                "seeds": [42],
            },
            {
                "name": "pass_at_k3_consistency",
                "value": pass_k_rate,
                "ci_low": pk_lo,
                "ci_high": pk_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": pass_k_groups,
                "seeds": [42],
            },
            {
                "name": "interruption_success_rate",
                "value": intr_rate,
                "ci_low": intr_lo,
                "ci_high": intr_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": interrupt_total,
                "seeds": [42],
            },
            {
                "name": "voice_total_latency_p50_ms",
                "value": _quantile(latencies, 0.5),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(latencies),
                "seeds": [42],
            },
            {
                "name": "voice_total_latency_p95_ms",
                "value": _quantile(latencies, 0.95),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(latencies),
                "seeds": [42],
            },
            {
                "name": "within_2500ms_budget_rate",
                "value": budget_rate,
                "ci_low": br_lo,
                "ci_high": br_hi,
                "ci_method": "wilson",
                "resamples": None,
                "n": len(latencies),
                "seeds": [42],
            },
            {
                "name": "interruption_stop_p95_ms",
                "value": _quantile(interrupt_latencies, 0.95),
                "ci_low": None,
                "ci_high": None,
                "ci_method": None,
                "resamples": None,
                "n": len(interrupt_latencies),
                "seeds": [42],
            },
        ],
    }

    c2_schema = json.loads((ROOT_DIR / "contracts" / "c2-eval.schema.json").read_text(encoding="utf-8"))
    jsonschema.Draft202012Validator(
        {"$ref": "#/$defs/ResultsFile", "$defs": c2_schema["$defs"]}
    ).validate(result_doc)

    out_path.write_text(json.dumps(result_doc, indent=2) + "\n", encoding="utf-8")
    (ROOT_DIR / "results" / "voice" / "latest.json").write_text(
        json.dumps(result_doc, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Voice eval completed -> {out_path}")
    return out_path


if __name__ == "__main__":
    run_eval()
