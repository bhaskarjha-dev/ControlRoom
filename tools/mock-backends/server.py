from __future__ import annotations

import asyncio
import hashlib
import json
import os
import secrets
import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from corpus import CHANGES, search_corpus
from fastapi import FastAPI, Header, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, RedirectResponse, StreamingResponse
from llm import compute_cost_inr, generate_live_or_grounded_answer
from oidc import LocalOidcAuthority
from pydantic import BaseModel

app = FastAPI(title="ControlRoom Standalone C3/C4/OIDC Mock Backend", version="0.3.0")
OIDC_ISSUER = os.environ.get("OIDC_ISSUER_URL", "http://127.0.0.1:8010/oidc")
authority = LocalOidcAuthority(issuer=OIDC_ISSUER)


def now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def make_trace_id() -> str:
    return secrets.token_hex(16)


@dataclass
class RunRecord:
    run_id: str
    trace_id: str
    tenant_id: str
    sub: str
    backend: str
    query: str
    scenario: str
    state: str = "created"
    events: list[dict[str, Any]] = field(default_factory=list)
    cancel_requested: bool = False
    approval_event: asyncio.Event = field(default_factory=asyncio.Event)
    decision_payload: dict[str, Any] | None = None
    finished: bool = False
    update_signal: asyncio.Condition = field(default_factory=asyncio.Condition)


@dataclass
class ApprovalRecord:
    approval_id: str
    run_id: str
    tenant_id: str
    action_hash: str
    tool_name: str
    preview: dict[str, Any]
    risk: str
    expires_at: str
    citation: dict[str, Any] | None
    status: str = "pending"
    approver_sub: str | None = None
    decision: str | None = None
    reason: str | None = None
    receipt_jti: str | None = None
    decided_at: str | None = None


RUNS: dict[str, RunRecord] = {}
APPROVALS: dict[str, ApprovalRecord] = {}


class CreateRunRequest(BaseModel):
    query: str
    scenario: str | None = None
    as_of: str | None = None


class DecideApprovalRequest(BaseModel):
    action_hash: str
    decision: str
    reason: str


class SearchRequest(BaseModel):
    query: str
    top_k: int = 5
    as_of: str | None = None


class AnswerRequest(BaseModel):
    query: str
    as_of: str | None = None
    snapshot_tag: str | None = None
    stream: bool = True


async def _append_event(run: RunRecord, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
    seq = len(run.events) + 1
    evt = {
        "run_id": run.run_id,
        "seq": seq,
        "timestamp": now_iso(),
        "trace_id": run.trace_id,
        "type": event_type,
        "payload": payload,
    }
    run.events.append(evt)
    async with run.update_signal:
        run.update_signal.notify_all()
    return evt


def _infer_scenario(query: str, explicit: str | None) -> str:
    if explicit:
        return explicit
    q = query.lower()
    if "interrupt" in q or "cancel" in q or "slow" in q:
        return "mid_tool_interrupt"
    if "expired" in q:
        return "expired_approval"
    if "reattach" in q or "dlg" in q:
        return "reattach_resume"
    if "reject" in q:
        return "happy_approval"
    if "kyc" in q or "ticket" in q or "approve" in q or "remediation" in q:
        return "happy_approval"
    return "happy_approval"


async def _drive_dutybound_run(run: RunRecord, groups: list[str]) -> None:
    try:
        run.state = "running"
        await _append_event(
            run,
            "run.started",
            {
                "tenant_id": run.tenant_id,
                "backend": "dutybound",
                "origin": "a2a:regulatory-impact-agent",
                "a2a_state": "working",
                "snapshot_tag": "corpus-2026-10-15",
                "as_of": "2026-10-15",
            },
        )
        await asyncio.sleep(0.08)
        if run.cancel_requested:
            await _finalize_cancelled(run)
            return

        await _append_event(
            run,
            "tool_call.started",
            {
                "tool_call_id": f"tc_{run.run_id}_1",
                "tool_name": "search_circulars",
                "redacted_args": {"query": run.query[:80], "top_k": 3, "as_of": "2026-10-15"},
            },
        )

        # Mid-tool interrupt scenario lingers briefly so explicit POST cancel can hit mid-tool.
        if run.scenario == "mid_tool_interrupt":
            for _ in range(40):
                if run.cancel_requested:
                    await _append_event(
                        run,
                        "tool_call.finished",
                        {
                            "tool_call_id": f"tc_{run.run_id}_1",
                            "tool_name": "search_circulars",
                            "status": "failed",
                            "duration_ms": 220,
                            "result_summary": "Aborted mid-tool after explicit POST cancel",
                        },
                    )
                    await _finalize_cancelled(run)
                    return
                await asyncio.sleep(0.1)

        await asyncio.sleep(0.12)
        if run.cancel_requested:
            await _append_event(
                run,
                "tool_call.finished",
                {
                    "tool_call_id": f"tc_{run.run_id}_1",
                    "tool_name": "search_circulars",
                    "status": "failed",
                    "duration_ms": 140,
                    "result_summary": "Cancelled mid-step",
                },
            )
            await _finalize_cancelled(run)
            return

        passages = search_corpus(run.query, tenant_id=run.tenant_id, groups=groups, top_k=2)
        top = passages[0] if passages else None
        await _append_event(
            run,
            "tool_call.finished",
            {
                "tool_call_id": f"tc_{run.run_id}_1",
                "tool_name": "search_circulars",
                "status": "completed",
                "duration_ms": 180,
                "result_summary": f"Retrieved {len(passages)} authorized clauses",
            },
        )

        citation_payload: dict[str, Any] | None = None
        if top:
            citation_payload = {
                "doc_id": top["doc_id"],
                "clause_id": top["clause_id"],
                "span": top["span"],
                "asOf": top["as_of"],
                "quote": top["snippet"],
                "link_url": top["link_url"],
                "snapshot_tag": top["snapshot_tag"],
                "tenant_id": top["tenant_id"],
            }
            await _append_event(run, "citation", citation_payload)

        answer = generate_live_or_grounded_answer(run.query, passages)
        words = answer["text"].split(" ")
        chunk_size = 5
        for i in range(0, len(words), chunk_size):
            if run.cancel_requested:
                await _finalize_cancelled(run)
                return
            piece = " ".join(words[i : i + chunk_size])
            if i + chunk_size < len(words):
                piece += " "
            await _append_event(run, "text.delta", {"delta": piece})
            await asyncio.sleep(0.05)

        if run.scenario in ("happy_approval", "expired_approval"):
            approval_id = f"appr_{secrets.token_hex(4)}"
            action_hash = hashlib.sha256(f"{run.run_id}:{approval_id}".encode()).hexdigest()[:32]
            expires_at = (
                "2024-01-01T00:00:00.000Z"
                if run.scenario == "expired_approval"
                else (datetime.now(UTC) + timedelta(hours=2)).isoformat().replace("+00:00", "Z")
            )
            preview = {
                "system": "compliance-tracker",
                "operation": "update_control_cadence",
                "title": f"Update compliance control cadence for {run.tenant_id}",
                "fields": {
                    "tenant_id": run.tenant_id,
                    "control_id": "CTL-KYC-04" if run.tenant_id == "tenant_a" else "BRK-LODR-30",
                    "effective_as_of": top["as_of"] if top else "2026-10-15",
                    "risk_review": True,
                },
            }
            APPROVALS[approval_id] = ApprovalRecord(
                approval_id=approval_id,
                run_id=run.run_id,
                tenant_id=run.tenant_id,
                action_hash=action_hash,
                tool_name="create_remediation_ticket",
                preview=preview,
                risk="high",
                expires_at=expires_at,
                citation=citation_payload,
            )
            await _append_event(
                run,
                "tool_call.started",
                {
                    "tool_call_id": f"tc_{run.run_id}_2",
                    "tool_name": "create_remediation_ticket",
                    "redacted_args": {"control_id": preview["fields"]["control_id"]},
                },
            )
            run.state = "awaiting_approval"
            await _append_event(
                run,
                "approval.requested",
                {
                    "approval_id": approval_id,
                    "action_hash": action_hash,
                    "tool_name": "create_remediation_ticket",
                    "preview": preview,
                    "risk": "high",
                    "expires_at": expires_at,
                    "a2a_state": "working",
                    **({"citation": citation_payload} if citation_payload else {}),
                },
            )

            if run.scenario == "expired_approval":
                await _append_event(
                    run,
                    "error",
                    {
                        "reason_code": "APPROVAL_EXPIRED",
                        "message": "Approval deadline passed prior to reviewer confirmation.",
                        "retryable": False,
                    },
                )
                await _append_event(
                    run,
                    "usage",
                    {
                        "input_tokens": answer["input_tokens"],
                        "cached_tokens": answer["cached_tokens"],
                        "output_tokens": answer["output_tokens"],
                        "cost_inr": answer["cost_inr"],
                        "latency_ms": 620,
                    },
                )
                run.state = "completed"
                run.finished = True
                await _append_event(
                    run,
                    "run.finished",
                    {"state": "completed", "reason_code": "approval_expired_partial"},
                )
                return

            while not run.approval_event.is_set():
                if run.cancel_requested:
                    await _finalize_cancelled(run)
                    return
                await asyncio.sleep(0.05)

            decision = run.decision_payload or {}
            is_approved = decision.get("decision") == "approved"
            await _append_event(
                run,
                "approval.decided",
                {
                    "approval_id": approval_id,
                    "action_hash": action_hash,
                    "approver_sub": decision.get("approver_sub", run.sub),
                    "decision": "approved" if is_approved else "rejected",
                    "reason": decision.get("reason", "Reviewed"),
                    **(
                        {"receipt_jti": decision["receipt_jti"]}
                        if decision.get("receipt_jti")
                        else {}
                    ),
                },
            )
            if is_approved:
                await _append_event(
                    run,
                    "tool_call.finished",
                    {
                        "tool_call_id": f"tc_{run.run_id}_2",
                        "tool_name": "create_remediation_ticket",
                        "status": "completed",
                        "duration_ms": 115,
                        "result_summary": f"Remediation ticket created under approval {approval_id}",
                        "idempotency_key": f"idem_{approval_id}",
                        "approval_id": approval_id,
                    },
                )
                await _append_event(
                    run,
                    "text.delta",
                    {"delta": f" Remediation ticket executed cleanly ({approval_id})."},
                )
            else:
                await _append_event(
                    run,
                    "tool_call.finished",
                    {
                        "tool_call_id": f"tc_{run.run_id}_2",
                        "tool_name": "create_remediation_ticket",
                        "status": "failed",
                        "duration_ms": 20,
                        "result_summary": "Write skipped after reviewer rejection",
                        "approval_id": approval_id,
                    },
                )
                run.state = "rejected"
                run.finished = True
                await _append_event(
                    run,
                    "usage",
                    {
                        "input_tokens": answer["input_tokens"],
                        "cached_tokens": answer["cached_tokens"],
                        "output_tokens": answer["output_tokens"],
                        "cost_inr": answer["cost_inr"],
                        "latency_ms": 540,
                    },
                )
                await _append_event(
                    run,
                    "run.finished",
                    {"state": "rejected", "reason_code": "rejected_by_approver"},
                )
                return

        await _append_event(
            run,
            "usage",
            {
                "input_tokens": answer["input_tokens"],
                "cached_tokens": answer["cached_tokens"],
                "output_tokens": answer["output_tokens"],
                "cost_inr": answer["cost_inr"],
                "latency_ms": 480,
                "calls": [
                    {
                        "operation": "chat",
                        "alias": answer["alias"],
                        "resolved_model": answer["resolved_model"],
                    }
                ],
            },
        )
        run.state = "completed"
        run.finished = True
        await _append_event(run, "run.finished", {"state": "completed", "reason_code": "ok"})
    except Exception as exc:
        run.state = "failed"
        run.finished = True
        await _append_event(
            run,
            "error",
            {"reason_code": "INTERNAL_ERROR", "message": str(exc), "retryable": False},
        )
        await _append_event(
            run,
            "run.finished",
            {"state": "failed", "reason_code": "internal_error"},
        )


async def _finalize_cancelled(run: RunRecord) -> None:
    if run.finished:
        return
    await _append_event(
        run,
        "usage",
        {
            "input_tokens": 350,
            "cached_tokens": 0,
            "output_tokens": 24,
            "cost_inr": compute_cost_inr("chat-default", 350, 0, 24),
            "latency_ms": 210,
        },
    )
    run.state = "cancelled"
    run.finished = True
    await _append_event(
        run,
        "run.finished",
        {"state": "cancelled", "reason_code": "cancelled_by_caller"},
    )


@app.get("/healthz")
def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/.well-known/agent-card.json")
def agent_card() -> dict[str, Any]:
    return {
        "name": "Dutybound Compliance Agent",
        "version": "1.0.0",
        "protocolVersion": "1.0",
        "url": os.environ.get("DUTYBOUND_URL", "http://127.0.0.1:8010"),
        "capabilities": {"streaming": True, "stateTransitionHistory": True},
        "approvalStateMapping": {"awaiting_approval": "working"},
    }


@app.get("/oidc/.well-known/openid-configuration")
def oidc_discovery() -> dict[str, object]:
    return authority.discovery()


@app.get("/oidc/jwks.json")
def oidc_jwks() -> dict[str, object]:
    return authority.jwks()


@app.get("/oidc/authorize")
def oidc_authorize(
    redirect_uri: str,
    code_challenge: str,
    state: str = "",
    user_id: str = "user_a",
    audience: str = "mcp://citeright",
) -> RedirectResponse:
    code = authority.create_auth_code(
        user_id=user_id, redirect_uri=redirect_uri, code_challenge=code_challenge, audience=audience
    )
    sep = "&" if "?" in redirect_uri else "?"
    return RedirectResponse(url=f"{redirect_uri}{sep}code={code}&state={state}", status_code=302)


@app.post("/oidc/token")
async def oidc_token(request: Request) -> JSONResponse:
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        body = await request.json()
    else:
        form = await request.form()
        body = dict(form)
    grant_type = str(body.get("grant_type", "authorization_code"))
    if grant_type == "dev_principal":
        user_id = str(body.get("user_id", "user_a"))
        audience = str(body.get("audience", "mcp://citeright"))
        return JSONResponse(authority.issue_tokens(user_id=user_id, audience=audience))

    code = str(body.get("code", ""))
    redirect_uri = str(body.get("redirect_uri", ""))
    code_verifier = str(body.get("code_verifier", ""))
    return JSONResponse(authority.exchange_code(code, redirect_uri, code_verifier))


@app.post("/v1/search")
def citeright_search(
    req: SearchRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    claims = authority.verify_bearer(authorization, expected_audience="mcp://citeright")
    tenant_id = str(claims["tenant_id"])
    groups = [str(g) for g in (claims.get("groups") or [])]
    passages = search_corpus(
        req.query, tenant_id=tenant_id, groups=groups, top_k=req.top_k, as_of=req.as_of
    )
    return {
        "snapshot_tag": "corpus-2026-11-01",
        "tenant_id": tenant_id,
        "passages": passages,
    }


@app.get("/v1/changes")
def citeright_changes(since: str = "2026-10-01") -> dict[str, Any]:
    return {"since": since, "changes": CHANGES}


@app.post("/v1/answer")
async def citeright_answer(
    req: AnswerRequest,
    request: Request,
    authorization: str | None = Header(default=None),
    accept: str | None = Header(default=None),
):
    claims = authority.verify_bearer(authorization, expected_audience="mcp://citeright")
    tenant_id = str(claims["tenant_id"])
    groups = [str(g) for g in (claims.get("groups") or [])]
    run_id = f"cr_{secrets.token_hex(6)}"
    trace_id = make_trace_id()
    passages = search_corpus(req.query, tenant_id=tenant_id, groups=groups, top_k=3, as_of=req.as_of)
    refused = len(passages) == 0
    answer = generate_live_or_grounded_answer(req.query, passages)

    citations = [
        {
            "doc_id": p["doc_id"],
            "clause_id": p["clause_id"],
            "span": p["span"],
            "asOf": p["as_of"],
            "quote": p["snippet"],
            "link_url": p["link_url"],
            "snapshot_tag": p["snapshot_tag"],
            "tenant_id": p["tenant_id"],
        }
        for p in passages
    ]
    as_of = req.as_of or (passages[0]["as_of"] if passages else "2026-11-01")
    disclaimer = "Informational regulatory retrieval under verified caller ACLs."

    wants_sse = req.stream or (accept is not None and "text/event-stream" in accept)
    if not wants_sse:
        return {
            "run_id": run_id,
            "trace_id": trace_id,
            "tenant_id": tenant_id,
            "answer": answer["text"],
            "citations": citations,
            "refused": refused,
            "refusal_code": "OUT_OF_CORPUS_JURISDICTION" if refused else None,
            "snapshot_tag": req.snapshot_tag or "corpus-2026-11-01",
            "as_of": as_of,
            "disclaimer": disclaimer,
            "usage": {
                "input_tokens": answer["input_tokens"],
                "cached_tokens": answer["cached_tokens"],
                "output_tokens": answer["output_tokens"],
                "cost_inr": answer["cost_inr"],
                "latency_ms": 190,
                "calls": [
                    {
                        "operation": "answer",
                        "alias": answer["alias"],
                        "resolved_model": answer["resolved_model"],
                    }
                ],
            },
        }

    async def event_stream():
        seq = 0

        def frame(etype: str, payload: dict[str, Any]) -> str:
            nonlocal seq
            seq += 1
            body = {
                "run_id": run_id,
                "seq": seq,
                "timestamp": now_iso(),
                "trace_id": trace_id,
                "type": etype,
                "payload": payload,
            }
            return f"id: {seq}\nevent: {etype}\ndata: {json.dumps(body)}\n\n"

        yield frame(
            "run.started",
            {
                "tenant_id": tenant_id,
                "backend": "citeright",
                "snapshot_tag": req.snapshot_tag or "corpus-2026-11-01",
                "as_of": as_of,
                "disclaimer": disclaimer,
            },
        )
        for cit in citations:
            if await request.is_disconnected():
                return
            yield frame("citation", cit)

        if refused:
            yield frame(
                "error",
                {
                    "reason_code": "OUT_OF_CORPUS_JURISDICTION",
                    "message": "Query is outside indexed RBI/SEBI regulatory snapshot.",
                    "retryable": False,
                },
            )
        else:
            words = answer["text"].split(" ")
            for i in range(0, len(words), 5):
                if await request.is_disconnected():
                    return
                piece = " ".join(words[i : i + 5])
                if i + 5 < len(words):
                    piece += " "
                yield frame("text.delta", {"delta": piece})
                await asyncio.sleep(0.03)

        yield frame(
            "usage",
            {
                "input_tokens": answer["input_tokens"],
                "cached_tokens": answer["cached_tokens"],
                "output_tokens": answer["output_tokens"],
                "cost_inr": answer["cost_inr"],
                "latency_ms": 180,
                "calls": [
                    {
                        "operation": "answer",
                        "alias": answer["alias"],
                        "resolved_model": answer["resolved_model"],
                    }
                ],
            },
        )
        yield frame(
            "run.finished",
            {
                "state": "rejected" if refused else "completed",
                "refused": refused,
                "refusal_code": "OUT_OF_CORPUS_JURISDICTION" if refused else None,
            },
        )

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.post("/v1/runs")
async def create_run(
    req: CreateRunRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, str]:
    claims = authority.verify_bearer(authorization, expected_audience="dutybound")
    tenant_id = str(claims["tenant_id"])
    sub = str(claims["sub"])
    groups = [str(g) for g in (claims.get("groups") or [])]

    run_id = f"run_{secrets.token_hex(6)}"
    trace_id = make_trace_id()
    scenario = _infer_scenario(req.query, req.scenario)
    run = RunRecord(
        run_id=run_id,
        trace_id=trace_id,
        tenant_id=tenant_id,
        sub=sub,
        backend="dutybound",
        query=req.query,
        scenario=scenario,
    )
    RUNS[run_id] = run
    asyncio.create_task(_drive_dutybound_run(run, groups))
    return {"run_id": run_id, "state": run.state, "trace_id": trace_id}


@app.get("/v1/runs/{run_id}/events")
async def stream_run_events(
    run_id: str,
    request: Request,
    after: int = Query(default=0, ge=0),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    authorization: str | None = Header(default=None),
):
    claims = authority.verify_bearer(authorization, expected_audience="dutybound")
    run = RUNS.get(run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    if run.tenant_id != claims["tenant_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-tenant forbidden")

    cursor = after
    if last_event_id and last_event_id.isdigit():
        cursor = max(cursor, int(last_event_id))

    async def sse_generator():
        sent_idx = 0
        if cursor > 0 and not run.finished:
            await _append_event(
                run,
                "run.resumed",
                {"from_seq": cursor, "reason": "after_seq_reattach"},
            )

        while True:
            if await request.is_disconnected():
                return
            while sent_idx < len(run.events):
                evt = run.events[sent_idx]
                sent_idx += 1
                if int(evt["seq"]) > cursor:
                    yield f"id: {evt['seq']}\nevent: {evt['type']}\ndata: {json.dumps(evt)}\n\n"
            if run.finished and sent_idx >= len(run.events):
                return
            async with run.update_signal:
                try:
                    await asyncio.wait_for(run.update_signal.wait(), timeout=0.5)
                except TimeoutError:
                    continue

    return StreamingResponse(sse_generator(), media_type="text/event-stream")


@app.post("/v1/runs/{run_id}/cancel")
async def cancel_run(
    run_id: str,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    claims = authority.verify_bearer(authorization, expected_audience="dutybound")
    run = RUNS.get(run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Run not found")
    if run.tenant_id != claims["tenant_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-tenant forbidden")

    run.cancel_requested = True
    run.approval_event.set()
    for _ in range(50):
        if run.finished:
            break
        await asyncio.sleep(0.05)
    return {"run_id": run_id, "state": run.state, "reason_code": "cancelled_by_caller"}


@app.get("/v1/approvals")
def list_approvals(
    status_filter: str = Query(default="pending", alias="status"),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    claims = authority.verify_bearer(authorization, expected_audience="dutybound")
    tenant_id = str(claims["tenant_id"])
    rows = []
    for appr in APPROVALS.values():
        if appr.tenant_id != tenant_id:
            continue
        if status_filter != "all" and appr.status != status_filter:
            continue
        rows.append(
            {
                "approval_id": appr.approval_id,
                "run_id": appr.run_id,
                "tenant_id": appr.tenant_id,
                "action_hash": appr.action_hash,
                "tool_name": appr.tool_name,
                "preview": appr.preview,
                "risk": appr.risk,
                "expires_at": appr.expires_at,
                "citation": appr.citation,
                "status": appr.status,
                "a2a_state": "working" if appr.status == "pending" else appr.status,
                "approver_sub": appr.approver_sub,
                "decision": appr.decision,
                "reason": appr.reason,
                "receipt_jti": appr.receipt_jti,
                "decided_at": appr.decided_at,
            }
        )
    return {"approvals": rows}


@app.post("/v1/approvals/{approval_id}/decide")
def decide_approval(
    approval_id: str,
    req: DecideApprovalRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    claims = authority.verify_bearer(authorization, expected_audience="dutybound")
    scopes = str(claims.get("scope", "")).split()
    if "dutybound:approve" not in scopes:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing dutybound:approve scope",
        )
    appr = APPROVALS.get(approval_id)
    if not appr:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Approval not found")
    if appr.tenant_id != claims["tenant_id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-tenant forbidden")
    if appr.action_hash != req.action_hash:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="action_hash mismatch")
    if appr.status != "pending":
        return {
            "approval_id": approval_id,
            "already_decided": True,
            "decision": appr.decision,
            "approver_sub": appr.approver_sub,
            "receipt_jti": appr.receipt_jti,
        }
    exp = datetime.fromisoformat(appr.expires_at.replace("Z", "+00:00"))
    if datetime.now(UTC) > exp:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Approval expired")
    if req.decision not in ("approved", "rejected"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid decision")

    receipt_jti = f"rcpt_{secrets.token_hex(6)}"
    appr.status = req.decision
    appr.decision = req.decision
    appr.approver_sub = str(claims["sub"])
    appr.reason = req.reason
    appr.receipt_jti = receipt_jti
    appr.decided_at = now_iso()

    run = RUNS.get(appr.run_id)
    if run:
        run.decision_payload = {
            "decision": req.decision,
            "approver_sub": appr.approver_sub,
            "reason": req.reason,
            "receipt_jti": receipt_jti,
        }
        run.approval_event.set()

    return {
        "approval_id": approval_id,
        "already_decided": False,
        "decision": req.decision,
        "approver_sub": appr.approver_sub,
        "receipt_jti": receipt_jti,
    }


def main() -> None:
    import uvicorn

    port = int(os.environ.get("MOCK_BACKEND_PORT", "8010"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")


if __name__ == "__main__":
    main()
