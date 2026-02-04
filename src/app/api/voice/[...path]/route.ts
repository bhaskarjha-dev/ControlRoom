import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { assertSameOrigin, getForwardedCiteRightToken } from "@/auth/forward";
import { getServerSession } from "@/auth/session";

function getVoiceServiceUrl(): string {
  return (process.env.VOICE_SERVICE_URL ?? "http://127.0.0.1:8020").replace(/\/+$/, "");
}

export async function GET(_request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const target = `${getVoiceServiceUrl()}/${path.join("/")}`;
  try {
    const resp = await fetch(target, { cache: "no-store" });
    const text = await resp.text();
    return new Response(text, {
      status: resp.status,
      headers: {
        "Content-Type": resp.headers.get("content-type") ?? "application/json",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Voice service unreachable" },
      { status: 503 },
    );
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!assertSameOrigin(request)) {
    return NextResponse.json({ error: "Origin check failed" }, { status: 403 });
  }
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const { path } = await context.params;
  const subPath = path.join("/");
  // Strictly enforce read-only CiteRight token forwarding on voice requests.
  const citerightToken = getForwardedCiteRightToken(session);

  try {
    const contentType = request.headers.get("content-type") ?? "";
    const headers: Record<string, string> = {
      Authorization: `Bearer ${citerightToken}`,
      "x-controlroom-read-only": "true",
    };
    let body: BodyInit | undefined;
    if (contentType.includes("multipart/form-data")) {
      body = await request.formData();
    } else {
      headers["Content-Type"] = contentType || "application/json";
      body = await request.text();
    }

    const resp = await fetch(`${getVoiceServiceUrl()}/${subPath}`, {
      method: "POST",
      headers,
      body,
      signal: request.signal,
    });
    const payload = await resp.arrayBuffer();
    return new Response(payload, {
      status: resp.status,
      headers: {
        "Content-Type": resp.headers.get("content-type") ?? "application/json",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Voice request failed" },
      { status: 502 },
    );
  }
}
