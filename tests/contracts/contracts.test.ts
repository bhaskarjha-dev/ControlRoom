import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { REPLAY_CATALOG, parseJsonlRunEvents } from "../../src/replay/transport";

const ROOT = resolve(import.meta.dirname, "../..");

describe("Embedded contracts C2, C3, C4, C5, C8 compliance", () => {
  it("verifies contracts/checksums.txt SHA-256 digests match every file in contracts/", () => {
    const checksumLines = readFileSync(join(ROOT, "contracts", "checksums.txt"), "utf8")
      .trim()
      .split(/\r?\n/);
    expect(checksumLines.length).toBeGreaterThanOrEqual(6);
    for (const line of checksumLines) {
      const [expectedHash, fileName] = line.split(/\s+/);
      expect(expectedHash).toMatch(/^[0-9a-f]{64}$/);
      expect(fileName).toBeTruthy();
      const actual = createHash("sha256")
        .update(readFileSync(join(ROOT, "contracts", fileName as string)))
        .digest("hex");
      expect(actual).toBe(expectedHash);
    }
  });

  it("validates every recording frame against C4 JSON Schema RunEventEnvelope", () => {
    const c4Schema = JSON.parse(
      readFileSync(join(ROOT, "contracts", "c4-dutybound.schema.json"), "utf8"),
    );
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    ajv.addSchema(c4Schema);
    const validate = ajv.getSchema("https://controlroom.local/contracts/c4-dutybound.schema.json#/$defs/RunEventEnvelope");
    expect(validate).toBeDefined();

    for (const entry of REPLAY_CATALOG) {
      const events = parseJsonlRunEvents(
        readFileSync(join(ROOT, entry.file.replace(/^\//, "")), "utf8"),
      );
      for (const ev of events) {
        const ok = validate?.(ev);
        expect(ok, JSON.stringify(validate?.errors)).toBe(true);
      }
    }
  });

  it("validates prices.yaml has dated public list prices and INR conversion", () => {
    const prices = YAML.parse(readFileSync(join(ROOT, "contracts", "prices.yaml"), "utf8"));
    expect(prices.as_of).toBeTruthy();
    expect(prices.usd_to_inr).toBeGreaterThan(70);
    expect(prices.aliases["chat-default"].input_per_1m_usd).toBeGreaterThan(0);
    expect(prices.aliases["local-voice"].gpu_hourly_inr).toBe(0);
  });
});
