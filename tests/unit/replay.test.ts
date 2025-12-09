import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseJsonlRunEvents,
  REPLAY_CATALOG,
  ReplayChatTransport,
} from "../../src/replay/transport";
import { reduceRunEvents } from "../../src/translate/projector";

const ROOT = resolve(import.meta.dirname, "../..");

describe("Replay recordings & ReplayChatTransport", () => {
  it("validates every committed recording in recordings/v1 against strict Zod RunEvent union", () => {
    for (const entry of REPLAY_CATALOG) {
      const files = [entry.file, ...Object.values(entry.branches ?? {})];
      for (const rel of files) {
        const abs = join(ROOT, rel.replace(/^\//, ""));
        const content = readFileSync(abs, "utf8");
        expect(Buffer.byteLength(content, "utf8")).toBeLessThanOrEqual(200 * 1024);

        const events = parseJsonlRunEvents(content);
        expect(events.length).toBeGreaterThanOrEqual(3);

        const projected = reduceRunEvents(events.map((raw) => ({ raw })));
        expect(projected.invalidEventCount).toBe(0);
        expect(projected.runId).toBeTruthy();
        expect(projected.traceId).toMatch(/^[0-9a-f]{32}$/);

        // Verify exact span substring alignment for every citation.
        for (const cit of projected.citations) {
          expect(cit.asOf).toBeTruthy();
          if (cit.span.text) {
            expect(cit.quote.slice(cit.span.start, cit.span.end)).toBe(cit.span.text);
          }
        }
      }
    }
  });

  it("supports instant ?at=<seq> slicing via ReplayChatTransport without off-origin requests", async () => {
    const requestedUrls: string[] = [];
    const transport = new ReplayChatTransport({
      recordingId: "dutybound-approval",
      atSeq: 4,
      cadenceMs: 0,
      fetchImpl: async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        requestedUrls.push(url);
        const abs = join(ROOT, url.replace(/^\//, ""));
        return new Response(readFileSync(abs, "utf8"), { status: 200 });
      },
    });

    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: "chat-replay",
      messageId: undefined,
      messages: [],
      abortSignal: undefined,
    });
    const reader = stream.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }

    expect(requestedUrls).toEqual(["/recordings/v1/dutybound-approval.jsonl"]);
    const runEvents = chunks.filter((c) => c.type === "data-run-event");
    expect(runEvents).toHaveLength(4);
  });
});
