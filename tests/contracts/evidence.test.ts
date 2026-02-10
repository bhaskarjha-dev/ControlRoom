import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");

describe("C8 evidence.json validation & Layer-2 isolation", () => {
  it("validates evidence.json against c8-evidence.schema.json and verifies all cited results exist", () => {
    const schema = JSON.parse(
      readFileSync(join(ROOT, "contracts", "c8-evidence.schema.json"), "utf8"),
    );
    const evidence = JSON.parse(readFileSync(join(ROOT, "evidence.json"), "utf8")) as {
      rows: Array<{ id: string; status: string; verifiability: string; results_path: string }>;
    };

    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    expect(validate(evidence), JSON.stringify(validate.errors)).toBe(true);

    const ac7 = evidence.rows.find((r) => r.id === "CR-AC7-OUTSIDE-REVIEWERS");
    expect(ac7).toBeDefined();
    expect(ac7?.status).toBe("withheld");
    expect(ac7?.verifiability).toBe("V2");

    for (const row of evidence.rows) {
      expect(existsSync(join(ROOT, row.results_path))).toBe(true);
    }
  });
});
