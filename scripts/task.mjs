import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  runEvalContracts,
  runEvalE2e,
  runEvalFidelity,
  runEvalFreshness,
  runEvalLighthouse,
  runEvalReplay,
  runEvalUx,
  runEvalVoice,
} from "./eval-runners.mjs";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const cmd = args[0] ?? "help";

function getArg(prefix, fallback) {
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function run(command, commandArgs, extraEnv = {}) {
  const isWinCmd = process.platform === "win32" && command.endsWith(".cmd");
  const execCmd = isWinCmd ? (process.env.ComSpec ?? "cmd.exe") : command;
  const execArgs = isWinCmd ? ["/d", "/s", "/c", command, ...commandArgs] : commandArgs;
  const res = spawnSync(execCmd, execArgs, {
    cwd: root,
    stdio: "inherit",
    shell: false,
    env: { ...process.env, ...extraEnv },
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const winPy = join(root, ".venv", "Scripts", "python.exe");
const nixPy = join(root, ".venv", "bin", "python");
const py = existsSync(winPy) ? winPy : existsSync(nixPy) ? nixPy : "python";

async function main() {
  switch (cmd) {
    case "test":
      run(pnpm, ["exec", "vitest", "run"]);
      run("uv", ["run", "pytest"]);
      break;
    case "check":
      run(pnpm, ["exec", "biome", "check", "."]);
      run(pnpm, ["exec", "tsc", "--noEmit"]);
      run(pnpm, ["exec", "vitest", "run"]);
      run("uv", ["run", "pytest"]);
      run("uv", ["run", "ruff", "check", "tools", "voice", "tests/python"]);
      await runEvalE2e();
      await runEvalReplay();
      break;
    case "data":
      run("node", [join(root, "scripts", "gen-contracts.mjs")]);
      break;
    case "eval": {
      const suite = getArg("--suite=", "all");
      if (suite === "contracts" || suite === "all") await runEvalContracts();
      if (suite === "fidelity" || suite === "all") await runEvalFidelity();
      if (suite === "e2e" || suite === "reattach" || suite === "auth" || suite === "all") {
        await runEvalE2e();
      }
      if (suite === "replay" || suite === "all") await runEvalReplay();
      if (suite === "freshness" || suite === "all") await runEvalFreshness();
      if (suite === "ux" || suite === "all") await runEvalUx();
      if (suite === "voice" || suite === "all") await runEvalVoice();
      if (suite === "lighthouse" || suite === "all") await runEvalLighthouse();
      break;
    }
    case "evidence":
      run(py, [join(root, "tools", "evidence", "compile_evidence.py")]);
      break;
    case "demo":
      run(pnpm, ["build"]);
      run(pnpm, ["build:replay"]);
      console.log(
        "Static replay ready in out/ and standalone live server ready in .next/standalone/",
      );
      break;
    default:
      console.log("Usage: node scripts/task.mjs <test|check|data|eval|evidence|demo>");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
