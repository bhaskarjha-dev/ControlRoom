"use client";

import { useCallback, useEffect, useState } from "react";
import { ApprovalCard } from "@/components/ApprovalCard";
import { DeskHeader, type PrincipalSummary } from "@/components/DeskHeader";
import type { ProjectedApproval } from "@/translate/projector";
import type { Citation, RiskLevel } from "@/translate/schema";

interface DbApprovalRow {
  approval_id: string;
  run_id: string;
  tenant_id: string;
  action_hash: string;
  tool_name: string;
  preview_json: {
    system: string;
    operation: string;
    title: string;
    fields: Record<string, string | number | boolean | null>;
  };
  citation_json: Citation | null;
  risk: RiskLevel;
  expires_at: string;
  status: "pending" | "approved" | "rejected";
  approver_sub: string | null;
  decision: string | null;
  reason: string | null;
  receipt_jti: string | null;
}

interface AuditLogRow {
  id: number;
  event_kind: string;
  actor_sub: string;
  tenant_id: string;
  run_id: string | null;
  approval_id: string | null;
  created_at: string;
}

function toProjectedApproval(row: DbApprovalRow): ProjectedApproval {
  return {
    approvalId: row.approval_id,
    actionHash: row.action_hash,
    toolName: row.tool_name,
    preview: row.preview_json,
    risk: row.risk,
    expiresAt: row.expires_at,
    citation: row.citation_json,
    a2aState: row.status === "pending" ? "working" : row.status,
    status: row.status,
    approverSub: row.approver_sub,
    decisionReason: row.reason,
    receiptJti: row.receipt_jti,
    requestedAtSeq: 1,
    decidedAtSeq: null,
  };
}

export default function ApprovalsPage() {
  const isReplay = process.env.NEXT_PUBLIC_BUILD_TARGET === "replay";
  const [principal, setPrincipal] = useState<PrincipalSummary | null>(null);
  const [approvals, setApprovals] = useState<ProjectedApproval[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    if (isReplay) {
      setApprovals([
        {
          approvalId: "appr_kyc_04_01",
          actionHash: "9c7e4b21a5f8c301d2e940b6f1a72d44",
          toolName: "create_remediation_ticket",
          preview: {
            system: "compliance-tracker",
            operation: "update_control_cadence",
            title: "Update CTL-KYC-04 periodic KYC cadence from 12y to 10y",
            fields: {
              tenant_id: "tenant_a",
              control_id: "CTL-KYC-04",
              new_cadence_years: 10,
              severity: "high",
            },
          },
          risk: "high",
          expiresAt: "2030-12-31T23:59:59.000Z",
          citation: {
            doc_id: "RBI-MD-KYC-2016-18",
            clause_id: "#38.a.ii",
            span: {
              start: 31,
              end: 122,
              text: "periodic updation for low-risk customers shall be carried out at least once every ten years",
            },
            asOf: "2026-10-15",
            quote:
              "Regulated Entities must ensure periodic updation for low-risk customers shall be carried out at least once every ten years with auditable consent logs.",
            link_url: "https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=11566",
          },
          a2aState: "working",
          status: "pending",
          approverSub: null,
          decisionReason: null,
          receiptJti: null,
          requestedAtSeq: 8,
          decidedAtSeq: null,
        },
      ]);
      return;
    }

    const authRes = await fetch("/api/auth/session", { cache: "no-store" });
    const authData = (await authRes.json()) as {
      authenticated: boolean;
      principal: PrincipalSummary | null;
    };
    setPrincipal(authData.principal);
    if (!authData.authenticated) {
      setApprovals([]);
      setAuditLogs([]);
      return;
    }
    const res = await fetch("/api/approvals?status=all", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as {
        approvals: DbApprovalRow[];
        auditLogs: AuditLogRow[];
      };
      setApprovals(data.approvals.map(toProjectedApproval));
      setAuditLogs(data.auditLogs);
    }
  }, [isReplay]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const handleSwitchUser = async (userId: "user_a" | "user_b") => {
    await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    await loadApprovals();
  };

  const handleDecide = async (
    approvalId: string,
    actionHash: string,
    decision: "approved" | "rejected",
    reason: string,
  ) => {
    if (isReplay) {
      setApprovals((prev) =>
        prev.map((a) =>
          a.approvalId === approvalId
            ? { ...a, status: decision, approverSub: "replay_reviewer", decisionReason: reason }
            : a,
        ),
      );
      setStatusMsg(`Static replay decision applied: ${decision}`);
      return;
    }

    const res = await fetch(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionHash, decision, reason }),
    });
    const data = (await res.json()) as { error?: string; detail?: string; feedback_id?: string };
    if (!res.ok) {
      setStatusMsg(data.error ?? data.detail ?? "Decision rejected by policy");
    } else {
      setStatusMsg(`Recorded ${decision} and emitted Holdout case ${data.feedback_id ?? ""}.`);
    }
    await loadApprovals();
  };

  const canApprove = isReplay || Boolean(principal?.scope.includes("dutybound:approve"));

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <DeskHeader principal={principal} onSwitchUser={isReplay ? undefined : handleSwitchUser} />

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-950">Approval Queue &amp; Audit Log</h1>
            <p className="text-xs text-slate-700">
              Pending and resolved A2A working approvals bound to source spans, asOf dates, and
              action hashes.
            </p>
          </div>
          {statusMsg && (
            <div
              role="status"
              className="rounded border border-sky-800 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-950"
            >
              {statusMsg}
            </div>
          )}
        </div>

        {approvals.length === 0 ? (
          <div className="rounded-xl border border-slate-300 bg-white p-6 text-sm text-slate-700">
            No approvals found for the active tenant. Start a Dutybound compliance run on the
            Console to inspect a live approval request.
          </div>
        ) : (
          <div className="space-y-4">
            {approvals.map((appr) => (
              <ApprovalCard
                key={appr.approvalId}
                approval={appr}
                canApprove={canApprove}
                onDecide={handleDecide}
              />
            ))}
          </div>
        )}

        {!isReplay && (
          <section className="rounded-xl border border-slate-300 bg-white p-4">
            <h2 className="text-sm font-bold text-slate-950">PostgreSQL Audit Log</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-700">
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2 pr-3">Actor</th>
                    <th className="py-2 pr-3">Tenant</th>
                    <th className="py-2 pr-3">Run / Approval</th>
                    <th className="py-2">Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((row) => (
                    <tr key={row.id} className="border-b border-slate-100">
                      <td className="mono py-1.5 pr-3 font-semibold">{row.event_kind}</td>
                      <td className="mono py-1.5 pr-3">{row.actor_sub}</td>
                      <td className="mono py-1.5 pr-3">{row.tenant_id}</td>
                      <td className="mono py-1.5 pr-3">
                        {row.approval_id ?? row.run_id ?? "system"}
                      </td>
                      <td className="mono py-1.5 text-slate-600">{row.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
