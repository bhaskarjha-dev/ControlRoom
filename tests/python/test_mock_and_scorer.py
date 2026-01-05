from __future__ import annotations

import asyncio
import importlib.util
import json
import sys
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[2]
MOCK_DIR = ROOT / "tools" / "mock-backends"
SCORER_PATH = ROOT / "tools" / "online-scorer" / "score_online.py"

sys.path.insert(0, str(MOCK_DIR))
import server as mock_server  # noqa: E402


def _load_scorer():
    spec = importlib.util.spec_from_file_location("score_online", SCORER_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.mark.asyncio
async def test_two_user_citeright_acl_isolation_and_c4_approval_flow() -> None:
    transport = httpx.ASGITransport(app=mock_server.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        tok_a = (
            await client.post(
                "/oidc/token",
                json={
                    "grant_type": "dev_principal",
                    "user_id": "user_a",
                    "audience": "mcp://citeright",
                },
            )
        ).json()
        tok_b = (
            await client.post(
                "/oidc/token",
                json={
                    "grant_type": "dev_principal",
                    "user_id": "user_b",
                    "audience": "mcp://citeright",
                },
            )
        ).json()

        # User A accesses tenant_a docs; User B is isolated from tenant_a docs.
        res_a = await client.post(
            "/v1/search",
            headers={"Authorization": f"Bearer {tok_a['citeright_token']}"},
            json={"query": "tenant_a CTL-KYC-04 internal bank"},
        )
        assert res_a.status_code == 200
        doc_ids_a = [p["doc_id"] for p in res_a.json()["passages"]]
        assert "TENANT-A-BANK-MEMO-2026" in doc_ids_a
        assert "TENANT-B-BROKER-MEMO-2026" not in doc_ids_a

        res_b = await client.post(
            "/v1/search",
            headers={"Authorization": f"Bearer {tok_b['citeright_token']}"},
            json={"query": "tenant_a CTL-KYC-04 internal bank"},
        )
        assert res_b.status_code == 200
        doc_ids_b = [p["doc_id"] for p in res_b.json()["passages"]]
        assert "TENANT-A-BANK-MEMO-2026" not in doc_ids_b

        # Start C4 Dutybound run under user_a.
        run_res = await client.post(
            "/v1/runs",
            headers={"Authorization": f"Bearer {tok_a['access_token']}"},
            json={"query": "Assess KYC periodic updation and create remediation ticket"},
        )
        assert run_res.status_code == 200
        run_id = run_res.json()["run_id"]

        pending = []
        for _ in range(40):
            approvals = (
                await client.get(
                    "/v1/approvals?status=pending",
                    headers={"Authorization": f"Bearer {tok_a['access_token']}"},
                )
            ).json()["approvals"]
            pending = [a for a in approvals if a["run_id"] == run_id]
            if pending:
                break
            await asyncio.sleep(0.05)

        assert len(pending) == 1
        appr = pending[0]
        assert appr["a2a_state"] == "working"
        assert appr["citation"]["asOf"] == "2026-10-15"

        # Cross-tenant user_b cannot approve tenant_a request.
        deny_res = await client.post(
            f"/v1/approvals/{appr['approval_id']}/decide",
            headers={"Authorization": f"Bearer {tok_b['access_token']}"},
            json={"action_hash": appr["action_hash"], "decision": "approved", "reason": "attempt"},
        )
        assert deny_res.status_code == 403

        ok_res = await client.post(
            f"/v1/approvals/{appr['approval_id']}/decide",
            headers={"Authorization": f"Bearer {tok_a['access_token']}"},
            json={
                "action_hash": appr["action_hash"],
                "decision": "approved",
                "reason": "Verified source span",
            },
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["already_decided"] is False

        # Reattach strictly after seq=3 must yield only seq > 3.
        ev_res = await client.get(
            f"/v1/runs/{run_id}/events?after=3",
            headers={"Authorization": f"Bearer {tok_a['access_token']}"},
        )
        assert ev_res.status_code == 200
        seqs = [
            json.loads(line[6:])["seq"]
            for line in ev_res.text.splitlines()
            if line.startswith("data: ")
        ]
        assert seqs
        assert min(seqs) > 3


@pytest.mark.asyncio
async def test_explicit_post_cancel_emits_cancelled_by_caller() -> None:
    transport = httpx.ASGITransport(app=mock_server.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        tok_a = (
            await client.post(
                "/oidc/token",
                json={"grant_type": "dev_principal", "user_id": "user_a"},
            )
        ).json()
        run_res = await client.post(
            "/v1/runs",
            headers={"Authorization": f"Bearer {tok_a['access_token']}"},
            json={"query": "Run mid_tool_interrupt scan", "scenario": "mid_tool_interrupt"},
        )
        run_id = run_res.json()["run_id"]
        await asyncio.sleep(0.15)
        cancel_res = await client.post(
            f"/v1/runs/{run_id}/cancel",
            headers={"Authorization": f"Bearer {tok_a['access_token']}"},
        )
        assert cancel_res.status_code == 200
        assert cancel_res.json()["state"] == "cancelled"
        assert cancel_res.json()["reason_code"] == "cancelled_by_caller"


def test_online_scorer_c2_output_validity(tmp_path: Path) -> None:
    scorer = _load_scorer()
    c2_dir = tmp_path / "var" / "c2"
    c2_dir.mkdir(parents=True)
    fb_line = {
        "record_kind": "feedback",
        "feedback_id": "fb_test_01",
        "run_id": "run_test_01",
        "seq": 5,
        "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
        "backend": "dutybound",
        "target_kind": "approval",
        "approval_id": "appr_1",
        "rating": "up",
        "reason": "clear_preview",
        "reason_code": "clear_preview",
        "tenant_id": "tenant_a",
        "created_at": "2026-11-28T10:00:00.000Z",
    }
    (c2_dir / "feedback.jsonl").write_text(json.dumps(fb_line) + "\n", encoding="utf-8")

    out_path = scorer.score_once(tmp_path / "var", tmp_path / "results")
    assert out_path is not None and out_path.exists()
    data = json.loads(out_path.read_text(encoding="utf-8"))
    assert data["schema_version"] == "1.0.0"
    assert "fb_test_01" in data["processed_feedback_ids"]
    cand_lines = (c2_dir / "candidates.jsonl").read_text(encoding="utf-8").strip().splitlines()
    assert len(cand_lines) == 1
