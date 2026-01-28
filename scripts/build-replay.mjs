import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const stageDir = join(root, "var", "replay-stage");
const outTarget = join(root, "out");

function cleanStageDir() {
  const nmPath = join(stageDir, "node_modules");
  if (existsSync(nmPath)) {
    try {
      const st = lstatSync(nmPath);
      if (st.isSymbolicLink()) {
        if (process.platform === "win32") rmdirSync(nmPath);
        else unlinkSync(nmPath);
      }
    } catch {
      // Best effort junction unlink
    }
  }
  rmSync(stageDir, { recursive: true, force: true });
}

cleanStageDir();
mkdirSync(stageDir, { recursive: true });

for (const item of [
  "src",
  "public",
  "contracts",
  "recordings",
  "next.config.ts",
  "tsconfig.json",
  "postcss.config.mjs",
  "package.json",
]) {
  const srcPath = join(root, item);
  if (existsSync(srcPath)) {
    cpSync(srcPath, join(stageDir, item), { recursive: true });
  }
}

for (const excluded of [
  join(stageDir, "src", "app", "api"),
  join(stageDir, "src", "app", "healthz"),
  join(stageDir, "src", "app", "readyz"),
  join(stageDir, "src", "server"),
  join(stageDir, "src", "db"),
  join(stageDir, "src", "auth"),
  join(stageDir, "src", "telemetry"),
]) {
  rmSync(excluded, { recursive: true, force: true });
}

const recordingsSrc = join(root, "recordings", "v1");
if (existsSync(recordingsSrc)) {
  const pubRec = join(stageDir, "public", "recordings", "v1");
  mkdirSync(pubRec, { recursive: true });
  cpSync(recordingsSrc, pubRec, { recursive: true });
}

const nmTarget = join(stageDir, "node_modules");
if (!existsSync(nmTarget)) {
  symlinkSync(
    join(root, "node_modules"),
    nmTarget,
    process.platform === "win32" ? "junction" : "dir",
  );
}

const isWin = process.platform === "win32";
const execCmd = isWin ? (process.env.ComSpec ?? "cmd.exe") : "pnpm";
const execArgs = isWin
  ? ["/d", "/s", "/c", "pnpm.cmd", "exec", "next", "build"]
  : ["exec", "next", "build"];
const res = spawnSync(execCmd, execArgs, {
  cwd: stageDir,
  stdio: "inherit",
  shell: false,
  env: {
    ...process.env,
    CONTROLROOM_BUILD_TARGET: "replay",
    NEXT_TELEMETRY_DISABLED: "1",
  },
});
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

rmSync(outTarget, { recursive: true, force: true });
cpSync(join(stageDir, "out"), outTarget, { recursive: true });
cleanStageDir();
console.log("Built static replay export cleanly to out/");
