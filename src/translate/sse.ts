import {
  applyParsedRunFrame,
  type ControlRoomUIMessageChunk,
  createInitialRunState,
  eventToUiMessageChunks,
} from "./projector";
import { type ParsedRunEventFrame, parseRunEventFrame, type RunEvent } from "./schema";

export interface RawSseFrame {
  id?: string;
  event?: string;
  data: string;
}

export class IncrementalSseParser {
  private buffer = "";
  private currentId: string | undefined;
  private currentEvent: string | undefined;
  private dataLines: string[] = [];

  feed(chunk: string): RawSseFrame[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const frames: RawSseFrame[] = [];

    while (true) {
      const nlIdx = this.buffer.indexOf("\n");
      if (nlIdx === -1) break;
      const line = this.buffer.slice(0, nlIdx);
      this.buffer = this.buffer.slice(nlIdx + 1);

      if (line === "") {
        const flushed = this.flushCurrent();
        if (flushed) frames.push(flushed);
        continue;
      }
      if (line.startsWith(":")) {
        continue;
      }
      const colonIdx = line.indexOf(":");
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
      if (value.startsWith(" ")) value = value.slice(1);

      if (field === "id") {
        this.currentId = value;
      } else if (field === "event") {
        this.currentEvent = value;
      } else if (field === "data") {
        this.dataLines.push(value);
      }
    }
    return frames;
  }

  finish(): RawSseFrame[] {
    if (this.buffer.length > 0) {
      this.buffer += "\n";
      const tail = this.feed("");
      const last = this.flushCurrent();
      return last ? [...tail, last] : tail;
    }
    const last = this.flushCurrent();
    return last ? [last] : [];
  }

  private flushCurrent(): RawSseFrame | null {
    if (this.dataLines.length === 0) {
      this.currentId = undefined;
      this.currentEvent = undefined;
      return null;
    }
    const frame: RawSseFrame = {
      id: this.currentId,
      event: this.currentEvent,
      data: this.dataLines.join("\n"),
    };
    this.currentId = undefined;
    this.currentEvent = undefined;
    this.dataLines = [];
    return frame;
  }
}

export function formatRunEventAsSse(event: RunEvent): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function sseByteStreamToUiChunkStream(
  byteStream: ReadableStream<Uint8Array>,
  options?: {
    initialLastSeq?: number;
    onEvent?: (frame: ParsedRunEventFrame) => void;
    onUnknownEvent?: (eventName: string) => void;
  },
): ReadableStream<ControlRoomUIMessageChunk> {
  const decoder = new TextDecoder();
  const parser = new IncrementalSseParser();
  let state = {
    ...createInitialRunState(),
    lastSeq: options?.initialLastSeq ?? 0,
  };
  let textStarted = false;
  let activeToolCallId: string | null = null;

  return new ReadableStream<ControlRoomUIMessageChunk>({
    async start(controller) {
      const reader = byteStream.getReader();
      try {
        const emitFrame = (raw: RawSseFrame) => {
          if (!raw.data || raw.data === "[DONE]") return;
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(raw.data);
          } catch {
            controller.enqueue({
              type: "error",
              errorText: "Malformed JSON frame in RunEvent SSE stream",
            });
            return;
          }
          const frame = parseRunEventFrame(parsedJson, raw.event);
          options?.onEvent?.(frame);
          if (frame.kind === "unknown") {
            options?.onUnknownEvent?.(frame.eventName);
            return;
          }
          const applied = applyParsedRunFrame(state, frame);
          state = applied.nextState;
          if (!applied.acceptedEvent) {
            if (frame.kind === "invalid") {
              controller.enqueue({
                type: "error",
                errorText: `Contract violation (${frame.eventName}): ${frame.message}`,
              });
            }
            return;
          }
          const converted = eventToUiMessageChunks(applied.acceptedEvent, {
            textStarted,
            activeToolCallId,
          });
          textStarted = converted.textStarted;
          activeToolCallId = converted.activeToolCallId;
          for (const chunk of converted.chunks) {
            controller.enqueue(chunk);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          for (const raw of parser.feed(text)) {
            emitFrame(raw);
          }
        }
        const remaining = decoder.decode();
        if (remaining) {
          for (const raw of parser.feed(remaining)) {
            emitFrame(raw);
          }
        }
        for (const raw of parser.finish()) {
          emitFrame(raw);
        }
        controller.close();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          controller.close();
          return;
        }
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
  });
}
