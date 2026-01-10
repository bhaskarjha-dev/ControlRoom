import type { ChatRequestOptions, ChatTransport } from "ai";
import type { ControlRoomUIMessage, ControlRoomUIMessageChunk } from "../translate/projector";
import { sseByteStreamToUiChunkStream } from "../translate/sse";

export interface LiveTransportOptions {
  backend: "dutybound" | "citeright";
  sessionId: string | null;
  scenario?: string;
  getLastSeq?: () => number;
  getRunId?: () => string | null;
  onRunStarted?: (runId: string) => void;
  onUnknownEvent?: (eventName: string) => void;
}

export class LiveChatTransport implements ChatTransport<ControlRoomUIMessage> {
  private opts: LiveTransportOptions;

  constructor(opts: LiveTransportOptions) {
    this.opts = opts;
  }

  updateOptions(next: Partial<LiveTransportOptions>): void {
    this.opts = { ...this.opts, ...next };
  }

  async sendMessages(
    options: {
      trigger: "submit-message" | "regenerate-message";
      chatId: string;
      messageId: string | undefined;
      messages: ControlRoomUIMessage[];
      abortSignal: AbortSignal | undefined;
    } & ChatRequestOptions,
  ): Promise<ReadableStream<ControlRoomUIMessageChunk>> {
    const lastUser = [...options.messages].reverse().find((m) => m.role === "user");
    const queryText =
      lastUser?.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
        .trim() || "Assess compliance status";

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: queryText,
        backend: this.opts.backend,
        sessionId: this.opts.sessionId,
        scenario: this.opts.scenario,
      }),
      signal: options.abortSignal,
    });

    if (!response.ok || !response.body) {
      const msg = await response.text();
      throw new Error(msg || `Chat stream failed (${response.status})`);
    }
    const headerRunId = response.headers.get("x-controlroom-run-id");
    if (headerRunId) {
      this.opts.onRunStarted?.(headerRunId);
    }

    return sseByteStreamToUiChunkStream(response.body, {
      initialLastSeq: 0,
      onEvent: (frame) => {
        if (frame.kind === "event") {
          this.opts.onRunStarted?.(frame.event.run_id);
        }
      },
      onUnknownEvent: this.opts.onUnknownEvent,
    });
  }

  async reconnectToStream(
    options: {
      chatId: string;
      abortSignal?: AbortSignal;
    } & ChatRequestOptions,
  ): Promise<ReadableStream<ControlRoomUIMessageChunk> | null> {
    const runId = this.opts.getRunId?.();
    if (!runId) return null;
    const afterSeq = this.opts.getLastSeq?.() ?? 0;

    const response = await fetch(
      `/api/runs/${encodeURIComponent(runId)}/events?after=${afterSeq}`,
      {
        headers: {
          Accept: "text/event-stream",
          "Last-Event-ID": String(afterSeq),
        },
        signal: options.abortSignal,
      },
    );
    if (!response.ok || !response.body) {
      return null;
    }
    return sseByteStreamToUiChunkStream(response.body, {
      initialLastSeq: afterSeq,
      onUnknownEvent: this.opts.onUnknownEvent,
    });
  }
}
