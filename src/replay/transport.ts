import type { ChatRequestOptions, ChatTransport } from "ai";
import {
  type ControlRoomUIMessage,
  type ControlRoomUIMessageChunk,
  eventToUiMessageChunks,
} from "../translate/projector";
import { parseRunEventFrame, type RunEvent } from "../translate/schema";

export interface ReplayCatalogEntry {
  id: string;
  title: string;
  backend: "dutybound" | "citeright";
  description: string;
  file: string;
  branches?: Record<string, string>;
}

export const REPLAY_CATALOG: ReplayCatalogEntry[] = [
  {
    id: "dutybound-approval",
    title: "Dutybound Compliance Assessment + Inline Approval",
    backend: "dutybound",
    description:
      "RBI KYC Master Direction impact run pausing on inline approval with highlighted source span and asOf date.",
    file: "/recordings/v1/dutybound-approval.jsonl",
    branches: {
      approved: "/recordings/v1/dutybound-approval-approved.jsonl",
      rejected: "/recordings/v1/dutybound-approval-rejected.jsonl",
    },
  },
  {
    id: "dutybound-interrupt",
    title: "Mid-Tool Explicit POST Cancellation",
    backend: "dutybound",
    description:
      "Run cancelled mid-tool execution via explicit POST cancel ending cleanly in cancelled_by_caller.",
    file: "/recordings/v1/dutybound-interrupt.jsonl",
  },
  {
    id: "dutybound-reattach",
    title: "Server-Resident Reattach (after=<seq>)",
    backend: "dutybound",
    description:
      "Disconnect at seq 6 and server reattach resuming cleanly with zero duplicate tool calls.",
    file: "/recordings/v1/dutybound-reattach.jsonl",
  },
  {
    id: "citeright-cited",
    title: "CiteRight Cited Regulatory Answer",
    backend: "citeright",
    description:
      "SEBI LODR disclosure inquiry with asOf effective date, highlighted passage spans, and cost breakdown.",
    file: "/recordings/v1/citeright-cited.jsonl",
  },
  {
    id: "citeright-refusal",
    title: "CiteRight Out-of-Scope Refusal",
    backend: "citeright",
    description: "Structured refusal with enumerated refusal_code and non-retryable guidance.",
    file: "/recordings/v1/citeright-refusal.jsonl",
  },
  {
    id: "dutybound-expired-a2a",
    title: "A2A Delegated Working Run & Expired Approval",
    backend: "dutybound",
    description:
      "A2A working task state with expired approval disabling controls and partial budget summary.",
    file: "/recordings/v1/dutybound-expired-a2a.jsonl",
  },
];

export function parseJsonlRunEvents(rawJsonl: string): RunEvent[] {
  const events: RunEvent[] = [];
  let lastSeq = 0;
  for (const line of rawJsonl.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const raw: unknown = JSON.parse(trimmed);
    const parsed = parseRunEventFrame(raw);
    if (parsed.kind === "event" && parsed.event.seq > lastSeq) {
      events.push(parsed.event);
      lastSeq = parsed.event.seq;
    }
  }
  return events;
}

export interface ReplayTransportConfig {
  recordingId: string;
  atSeq?: number;
  cadenceMs?: number;
  branch?: "approved" | "rejected";
  fetchImpl?: typeof fetch;
}

export class ReplayChatTransport implements ChatTransport<ControlRoomUIMessage> {
  private config: ReplayTransportConfig;

  constructor(config: ReplayTransportConfig) {
    this.config = config;
  }

  updateConfig(next: Partial<ReplayTransportConfig>): void {
    this.config = { ...this.config, ...next };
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
    return this.streamRecording(options.abortSignal);
  }

  async reconnectToStream(
    options: {
      chatId: string;
      abortSignal?: AbortSignal;
    } & ChatRequestOptions,
  ): Promise<ReadableStream<ControlRoomUIMessageChunk> | null> {
    return this.streamRecording(options.abortSignal);
  }

  private async streamRecording(
    abortSignal?: AbortSignal,
  ): Promise<ReadableStream<ControlRoomUIMessageChunk>> {
    const entry = REPLAY_CATALOG.find((r) => r.id === this.config.recordingId) ?? REPLAY_CATALOG[0];
    if (!entry) {
      throw new Error("Replay catalog is empty");
    }
    const targetFile =
      this.config.branch && entry.branches?.[this.config.branch]
        ? entry.branches[this.config.branch]
        : entry.file;
    if (!targetFile) {
      throw new Error(`Missing recording path for ${entry.id}`);
    }

    const fetcher = this.config.fetchImpl ?? fetch;
    const res = await fetcher(targetFile, { signal: abortSignal });
    if (!res.ok) {
      throw new Error(`Failed to load recording ${targetFile}: HTTP ${res.status}`);
    }
    const text = await res.text();
    const allEvents = parseJsonlRunEvents(text);
    const maxSeq = this.config.atSeq;
    const selected =
      typeof maxSeq === "number" && Number.isFinite(maxSeq) && maxSeq > 0
        ? allEvents.filter((e) => e.seq <= maxSeq)
        : allEvents;
    const cadenceMs = this.config.cadenceMs ?? 25;

    let textStarted = false;
    let activeToolCallId: string | null = null;
    return new ReadableStream<ControlRoomUIMessageChunk>({
      async start(controller) {
        for (const event of selected) {
          if (abortSignal?.aborted) {
            controller.close();
            return;
          }
          const converted = eventToUiMessageChunks(event, { textStarted, activeToolCallId });
          textStarted = converted.textStarted;
          activeToolCallId = converted.activeToolCallId;
          for (const chunk of converted.chunks) {
            controller.enqueue(chunk);
          }
          if (cadenceMs > 0 && typeof maxSeq !== "number") {
            await new Promise((r) => setTimeout(r, cadenceMs));
          }
        }
        controller.close();
      },
    });
  }
}
