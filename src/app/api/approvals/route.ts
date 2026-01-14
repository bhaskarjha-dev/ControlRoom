import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getForwardedDutyboundToken } from "@/auth/forward";
import { getServerSession } from "@/auth/session";
import { listApprovalsForTenant, listAuditLogsForTenant } from "@/db/store";
import { getDutyboundUrl } from "@/server/runs";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const statusFilter = request.nextUrl.searchParams.get("status") ?? "all";
  const dbRows = await listApprovalsForTenant(session.tenantId, statusFilter);
  const auditLogs = await listAuditLogsForTenant(session.tenantId);

  // Merge live Dutybound pending state if available.
  let upstreamApprovals: Array<Record<string, unknown>> = [];
  try {
    const up = await fetch(
      `${getDutyboundUrl()}/v1/approvals?status=${encodeURIComponent(statusFilter)}`,
      {
        headers: { Authorization: `Bearer ${getForwardedDutyboundToken(session)}` },
      },
    );
    if (up.ok) {
      const data = (await up.json()) as { approvals?: Array<Record<string, unknown>> };
      upstreamApprovals = data.approvals ?? [];
    }
  } catch {
    // Serve PostgreSQL state if upstream is paused.
  }

  return NextResponse.json({
    tenantId: session.tenantId,
    principalSub: session.sub,
    approvals: dbRows,
    upstreamApprovals,
    auditLogs,
  });
}
