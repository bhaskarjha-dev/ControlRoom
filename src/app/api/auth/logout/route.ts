import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/auth/session";

export async function POST() {
  const resp = NextResponse.json({ ok: true });
  resp.cookies.delete(SESSION_COOKIE_NAME);
  return resp;
}
