import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "controlroom",
    buildTarget: process.env.CONTROLROOM_BUILD_TARGET ?? "live",
  });
}
