"use client";

import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, XCircle } from "lucide-react";
import { useState } from "react";
import type { ProjectedApproval } from "@/translate/projector";
import { CitationHighlight } from "./CitationHighlight";

interface ApprovalCardProps {
  approval: ProjectedApproval;
  canApprove: boolean;
  onDecide: (
    approvalId: string,
    actionHash: string,
    decision: "approved" | "rejected",
    reason: string,
  ) => Promise<void> | void;
  busy?: boolean;
}

export function ApprovalCard({ approval, canApprove, onDecide, busy }: ApprovalCardProps) {
  const [reason, setReason] = useState("Verified cited clause span and effective date.");
  const isExpired =
    approval.status === "pending" && new Date(approval.expiresAt).getTime() <= Date.now();
  const isResolved = approval.status !== "pending";

  const riskBadgeClass =
    approval.risk === "critical" || approval.risk === "high"
      ? "border-rose-800 bg-rose-50 text-rose-950"
      : "border-amber-800 bg-amber-50 text-amber-950";

  return (
    <section
      data-testid={`approval-card-${approval.approvalId}`}
      aria-label={`Approval request ${approval.approvalId}`}
      className="rounded-xl border-2 border-slate-800 bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-800" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-950">{approval.preview.title}</h3>
            <span
              className={`mono rounded border px-2 py-0.5 text-xs font-semibold ${riskBadgeClass}`}
            >
              risk: {approval.risk}
            </span>
            <span className="mono rounded border border-sky-800 bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-950">
              a2a: {approval.a2aState}
            </span>
          </div>
          <p className="mono mt-1 text-xs text-slate-700">
            approval_id: {approval.approvalId} · action_hash: {approval.actionHash.slice(0, 16)}...
          </p>
        </div>

        <span
          className={`mono inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold ${
            isExpired
              ? "bg-rose-100 text-rose-950"
              : approval.status === "approved"
                ? "bg-emerald-100 text-emerald-950"
                : approval.status === "rejected"
                  ? "bg-rose-100 text-rose-950"
                  : "bg-slate-100 text-slate-900"
          }`}
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          {isExpired
            ? "EXPIRED"
            : isResolved
              ? approval.status.toUpperCase()
              : `expires ${new Date(approval.expiresAt).toLocaleString()}`}
        </span>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-300 bg-slate-50 p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Proposed Action Payload ({approval.preview.system} · {approval.preview.operation})
          </div>
          <dl className="mt-2 space-y-1 text-xs">
            {Object.entries(approval.preview.fields).map(([k, v]) => (
              <div
                key={k}
                className="flex justify-between gap-2 border-b border-slate-200 pb-1 last:border-0"
              >
                <dt className="mono font-medium text-slate-700">{k}</dt>
                <dd className="mono font-semibold text-slate-950">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          {approval.citation ? (
            <CitationHighlight citation={approval.citation} highlighted />
          ) : (
            <div className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
              No regulatory citation attached to this approval request.
            </div>
          )}
        </div>
      </div>

      {isResolved ? (
        <div
          data-testid="approval-resolved-banner"
          className={`mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
            approval.status === "approved"
              ? "border-emerald-800 bg-emerald-50 text-emerald-950"
              : "border-rose-800 bg-rose-50 text-rose-950"
          }`}
        >
          {approval.status === "approved" ? (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            <XCircle className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            Decision: <strong>{approval.status}</strong> by {approval.approverSub ?? "approver"}
          </span>
          {approval.decisionReason && <span>({approval.decisionReason})</span>}
          {approval.receiptJti && <span className="mono">receipt: {approval.receiptJti}</span>}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
          <div className="min-w-[240px] flex-1">
            <label
              htmlFor={`reason-${approval.approvalId}`}
              className="block text-xs font-semibold text-slate-800"
            >
              Reviewer Decision Rationale
            </label>
            <input
              id={`reason-${approval.approvalId}`}
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={isExpired || !canApprove || busy}
              className="mt-1 w-full rounded-md border border-slate-400 bg-white px-2.5 py-1.5 text-xs text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
            />
          </div>

          <div className="flex items-center gap-2">
            {!canApprove && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Approver scope required
              </span>
            )}
            <button
              type="button"
              data-testid={`approve-btn-${approval.approvalId}`}
              disabled={isExpired || !canApprove || busy || !reason.trim()}
              onClick={() => onDecide(approval.approvalId, approval.actionHash, "approved", reason)}
              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Approve Action
            </button>
            <button
              type="button"
              data-testid={`reject-btn-${approval.approvalId}`}
              disabled={isExpired || !canApprove || busy || !reason.trim()}
              onClick={() => onDecide(approval.approvalId, approval.actionHash, "rejected", reason)}
              className="inline-flex items-center gap-1.5 rounded-md bg-rose-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-900 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Reject
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
