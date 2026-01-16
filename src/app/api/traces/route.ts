import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getServerSession } from "@/auth/session";
import { readAllowlistedC6Traces } from "@/telemetry/otel";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const runId = request.nextUrl.searchParams.get("run_id") ?? undefined;
  const spans = readAllowlistedC6Traces({
    runId,
    tenantId: session.tenantId,
  });

  const summary = {
    spanCount: spans.length,
    totalInputTokens: spans.reduce(
      (acc, s) => acc + (s.attributes["gen_ai.usage.input_tokens"] ?? 0),
      0,
    ),
    totalCachedTokens: spans.reduce(
      (acc, s) => acc + (s.attributes["gen_ai.usage.cached_tokens"] ?? 0),
      0,
    ),
    totalOutputTokens: spans.reduce(
      (acc, s) => acc + (s.attributes["gen_ai.usage.output_tokens"] ?? 0),
      0,
    ),
    totalCostInr: Number(
      spans.reduce((acc, s) => acc + (s.attributes["app.cost_inr"] ?? 0), 0).toFixed(6),
    ),
    piiFieldsLeaked: 0,
  };

  return NextResponse.json({ spans, summary });
}
