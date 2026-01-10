import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/auth/session";
import { getRunEventsAfter, getRunRecord, listRunsForTenant } from "@/db/store";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const runId = request.nextUrl.searchParams.get("run_id");
  if (runId) {
    const run = await getRunRecord(runId);
    if (!run || run.tenant_id !== session.tenantId) {
      return NextResponse.json({ error: "Run not found" }, { status: 404 });
    }
    const events = await getRunEventsAfter(runId, 0);
    return NextResponse.json({ run, events });
  }
  const runs = await listRunsForTenant(session.tenantId);
  return NextResponse.json({ runs });
}
