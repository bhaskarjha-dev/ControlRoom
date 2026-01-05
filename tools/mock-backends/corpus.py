from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CorpusClause:
    doc_id: str
    clause_id: str
    title: str
    as_of: str
    snapshot_tag: str
    quote: str
    span_start: int
    span_end: int
    link_url: str
    tenant_id: str | None  # None = public regulatory circular; set = private tenant policy
    allowed_groups: tuple[str, ...]
    keywords: tuple[str, ...]


CORPUS: list[CorpusClause] = [
    CorpusClause(
        doc_id="RBI-MD-KYC-2016-18",
        clause_id="#38.a.ii",
        title="RBI Master Direction on Know Your Customer (KYC)",
        as_of="2026-10-15",
        snapshot_tag="corpus-2026-10-15",
        quote=(
            "Regulated Entities must ensure periodic updation for low-risk customers "
            "shall be carried out at least once every ten years with auditable consent logs."
        ),
        span_start=31,
        span_end=122,
        link_url="https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=11566",
        tenant_id=None,
        allowed_groups=(),
        keywords=("kyc", "periodic", "updation", "low-risk", "ten years", "customer", "केवाईसी", "ग्राहक", "दस", "कम जोखिम"),
    ),
    CorpusClause(
        doc_id="RBI-DLG-2023-41",
        clause_id="#6.1",
        title="RBI Guidelines on Default Loss Guarantee (DLG) in Digital Lending",
        as_of="2026-10-15",
        snapshot_tag="corpus-2026-10-15",
        quote=(
            "Regulated Entities: total amount of DLG cover on any outstanding portfolio "
            "shall not exceed five per cent of the total amount disbursed out of that loan portfolio."
        ),
        span_start=20,
        span_end=105,
        link_url="https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12514",
        tenant_id=None,
        allowed_groups=(),
        keywords=("dlg", "fldg", "default loss", "digital lending", "five per cent", "5%", "डिफ़ॉल्ट", "डिफॉल्ट", "गारंटी", "लेंडिंग", "ऋण"),
    ),
    CorpusClause(
        doc_id="RBI-IT-GOV-2023-107",
        clause_id="#14.2",
        title="RBI Master Direction on Information Technology Governance, Risk and Controls",
        as_of="2026-10-15",
        snapshot_tag="corpus-2026-10-15",
        quote=(
            "Master Direction: critical incident root cause analysis shall be submitted "
            "within seven working days to the Board IT Strategy Committee."
        ),
        span_start=18,
        span_end=100,
        link_url="https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12562",
        tenant_id=None,
        allowed_groups=(),
        keywords=("it governance", "incident", "root cause", "rca", "seven working days", "आईटी", "घटना", "मूल कारण", "कार्य दिवस", "सात"),
    ),
    CorpusClause(
        doc_id="SEBI-LODR-2015-REG30",
        clause_id="#Reg.30(6)(ii)",
        title="SEBI (Listing Obligations and Disclosure Requirements) Regulations",
        as_of="2026-11-01",
        snapshot_tag="corpus-2026-11-01",
        quote=(
            "Listed entities: all material events or information shall be disclosed "
            "within twenty four hours of occurrence unless board approval dictates an earlier 30-minute window."
        ),
        span_start=21,
        span_end=109,
        link_url="https://sebi.gov.in/legal/regulations/lodr-2015",
        tenant_id=None,
        allowed_groups=(),
        keywords=(
            "sebi",
            "lodr",
            "disclosure",
            "material events",
            "twenty four hours",
            "24 hours",
            "सेबी",
            "प्रकटीकरण",
            "घटना",
            "चौबीस",
            "घंटे",
        ),
    ),
    CorpusClause(
        doc_id="TENANT-A-BANK-MEMO-2026",
        clause_id="#CTL-KYC-04",
        title="Synthetic Commercial Bank Internal KYC Control Catalogue (Tenant A)",
        as_of="2026-10-15",
        snapshot_tag="corpus-2026-10-15",
        quote=(
            "Tenant A Internal Policy: control CTL-KYC-04 currently schedules low-risk customer "
            "re-KYC refresh at 12 years and requires remediation to 10 years."
        ),
        span_start=26,
        span_end=111,
        link_url="https://internal.tenant-a.example/controls/CTL-KYC-04",
        tenant_id="tenant_a",
        allowed_groups=("bank_compliance", "approvers"),
        keywords=("tenant_a", "ctl-kyc-04", "bank", "re-kyc", "internal", "kyc"),
    ),
    CorpusClause(
        doc_id="TENANT-B-BROKER-MEMO-2026",
        clause_id="#BRK-LODR-30",
        title="Synthetic Stockbroker Exchange Disclosure Playbook (Tenant B)",
        as_of="2026-11-01",
        snapshot_tag="corpus-2026-11-01",
        quote=(
            "Tenant B Broker Playbook: material exchange disclosures route through compliance "
            "escalation desk BRK-LODR-30 within 12 hours of detection."
        ),
        span_start=26,
        span_end=122,
        link_url="https://internal.tenant-b.example/playbooks/BRK-LODR-30",
        tenant_id="tenant_b",
        allowed_groups=("broker_desk",),
        keywords=("tenant_b", "brk-lodr-30", "broker", "disclosure", "sebi", "lodr"),
    ),
]

CHANGES: list[dict[str, str | None]] = [
    {
        "doc_id": "RBI-MD-KYC-2016-18",
        "version": "2026-10-15",
        "supersedes": None,
        "amends": "RBI/DBR/2015-16/18",
        "repeals": None,
        "effective_from": "2026-10-15",
    },
    {
        "doc_id": "SEBI-LODR-2015-REG30",
        "version": "2026-11-01",
        "supersedes": None,
        "amends": "SEBI/LAD-NRO/GN/2023/131",
        "repeals": None,
        "effective_from": "2026-11-01",
    },
]


def is_authorized(clause: CorpusClause, tenant_id: str, groups: list[str]) -> bool:
    if clause.tenant_id is None:
        return True
    if clause.tenant_id != tenant_id:
        return False
    if not clause.allowed_groups:
        return True
    return any(g in clause.allowed_groups for g in groups)


def search_corpus(
    query: str,
    tenant_id: str,
    groups: list[str],
    top_k: int = 5,
    as_of: str | None = None,
) -> list[dict[str, object]]:
    q_lower = query.lower()
    scored: list[tuple[float, CorpusClause]] = []
    for clause in CORPUS:
        if not is_authorized(clause, tenant_id=tenant_id, groups=groups):
            continue
        if as_of and clause.as_of > as_of:
            continue
        hits = sum(1 for kw in clause.keywords if kw in q_lower)
        # Prefer tenant-specific records slightly when matched explicitly.
        bonus = 0.5 if clause.tenant_id == tenant_id and hits > 0 else 0.0
        score = float(hits) + bonus
        if score > 0:
            scored.append((score, clause))

    if not scored:
        # Return highest-authority public clause matching tenant context if query is generic RBI/SEBI.
        if any(w in q_lower for w in ("mica", "eu ", "european", "gdpr", "sec 10b")):
            return []
        for clause in CORPUS:
            if is_authorized(clause, tenant_id=tenant_id, groups=groups):
                scored.append((0.25, clause))

    scored.sort(key=lambda item: item[0], reverse=True)
    results: list[dict[str, object]] = []
    for score, clause in scored[:top_k]:
        results.append(
            {
                "doc_id": clause.doc_id,
                "clause_id": clause.clause_id,
                "span": {
                    "start": clause.span_start,
                    "end": clause.span_end,
                    "text": clause.quote[clause.span_start : clause.span_end],
                },
                "score": round(score, 3),
                "snippet": clause.quote,
                "snapshot_tag": clause.snapshot_tag,
                "as_of": clause.as_of,
                "link_url": clause.link_url,
                "tenant_id": clause.tenant_id or "public",
            }
        )
    return results
