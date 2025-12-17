import { NextResponse } from "next/server";
import { checkDbReady } from "@/db/client";
import { getDutyboundUrl } from "@/server/runs";

export async function GET() {
  const dbOk = await checkDbReady();
  let backendOk = false;
  try {
    const res = await fetch(`${getDutyboundUrl()}/healthz`);
    backendOk = res.ok;
  } catch {
    backendOk = false;
  }

  const ready = dbOk && backendOk;
  return NextResponse.json(
    {
      status: ready ? "ready" : "degraded",
      postgres: dbOk ? "ok" : "unavailable",
      upstream: backendOk ? "ok" : "unavailable",
    },
    { status: ready ? 200 : 503 },
  );
}
