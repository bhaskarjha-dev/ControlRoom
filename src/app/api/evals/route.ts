import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { getDataDir } from "@/telemetry/c2-writer";

function readSuiteResults(resultsDir: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!existsSync(resultsDir)) return out;

  for (const suite of readdirSync(resultsDir)) {
    const suiteDir = join(resultsDir, suite);
    const latestFile = join(suiteDir, "latest.json");
    if (existsSync(latestFile)) {
      out[suite] = JSON.parse(readFileSync(latestFile, "utf8"));
      continue;
    }
    const directFile = join(suiteDir, "results.json");
    if (existsSync(directFile)) {
      out[suite] = JSON.parse(readFileSync(directFile, "utf8"));
      continue;
    }
    if (existsSync(suiteDir)) {
      const subdirs = readdirSync(suiteDir).sort().reverse();
      for (const sub of subdirs) {
        const candidate = join(suiteDir, sub, "results.json");
        if (existsSync(candidate)) {
          out[suite] = JSON.parse(readFileSync(candidate, "utf8"));
          break;
        }
      }
    }
  }
  return out;
}

export async function GET() {
  const resultsDir = process.env.CONTROLROOM_RESULTS_DIR ?? join(process.cwd(), "results");
  const suites = readSuiteResults(resultsDir);
  const candidatesPath = join(getDataDir(), "c2", "candidates.jsonl");
  let candidates: Array<Record<string, unknown>> = [];
  if (existsSync(candidatesPath)) {
    const lines = readFileSync(candidatesPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    candidates = lines
      .slice(-25)
      .reverse()
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  return NextResponse.json({
    suites,
    online: suites.online ?? null,
    candidatesCount: candidates.length,
    recentCandidates: candidates,
    outsideReviewers: {
      status: "withheld",
      note: "External practitioner review metrics stay empty until live sessions are executed.",
    },
  });
}
