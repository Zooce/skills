#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const LOOP_LIMIT = 2;
const OUTPUT_TAIL_CHARS = 4000;
const VERIFY_TIMEOUT_MS = 170_000;
const RECURSION_ENV = "ZOOCE_STOP_VERIFY_RUNNING";

function allowStop() {
  process.stdout.write("{}\n");
}

function followUp(message) {
  process.stdout.write(`${JSON.stringify({ followup_message: message })}\n`);
}

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function parsePayload(raw) {
  if (!raw.trim()) {
    return null;
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function workspaceRoot(payload) {
  if (typeof process.env.CURSOR_PROJECT_DIR === "string" && process.env.CURSOR_PROJECT_DIR) {
    return resolve(process.env.CURSOR_PROJECT_DIR);
  }
  if (Array.isArray(payload.workspace_roots) && typeof payload.workspace_roots[0] === "string") {
    return resolve(payload.workspace_roots[0]);
  }
  return resolve(process.cwd());
}

function git(root, args) {
  return spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
  });
}

function isGitRepo(root) {
  const result = git(root, ["rev-parse", "--is-inside-work-tree"]);
  return result.status === 0 && result.stdout.trim() === "true";
}

function defaultBranch(root) {
  const originHead = git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  if (originHead.status === 0) {
    const ref = originHead.stdout.trim();
    const prefix = "refs/remotes/origin/";
    if (ref.startsWith(prefix) && ref.length > prefix.length) {
      return ref.slice(prefix.length);
    }
  }
  for (const name of ["main", "master"]) {
    const local = git(root, ["rev-parse", "--verify", "--quiet", name]);
    if (local.status === 0) {
      return name;
    }
    const remote = git(root, ["rev-parse", "--verify", "--quiet", `origin/${name}`]);
    if (remote.status === 0) {
      return `origin/${name}`;
    }
  }
  return null;
}

function hasWorkToVerify(root) {
  if (!isGitRepo(root)) {
    return false;
  }
  const porcelain = git(root, ["status", "--porcelain"]);
  if (porcelain.status !== 0) {
    return false;
  }
  if (porcelain.stdout.trim().length > 0) {
    return true;
  }
  const base = defaultBranch(root);
  if (!base) {
    return false;
  }
  const diff = git(root, ["diff", "--quiet", `${base}...HEAD`]);
  return diff.status === 1;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function miseDefinesVerify(root) {
  for (const name of ["mise.toml", ".mise.toml"]) {
    const path = join(root, name);
    if (!existsSync(path)) {
      continue;
    }
    const text = readFileSync(path, "utf8");
    if (/^\s*\[tasks\.verify\]/m.test(text)) {
      return true;
    }
    if (/^\s*\[tasks\]/m.test(text) && /^\s*verify\s*=/m.test(text)) {
      return true;
    }
  }
  return false;
}

function npmDefinesVerify(root) {
  const path = join(root, "package.json");
  if (!existsSync(path)) {
    return false;
  }
  try {
    const pkg = readJson(path);
    return Boolean(pkg && pkg.scripts && typeof pkg.scripts.verify === "string" && pkg.scripts.verify);
  } catch {
    return false;
  }
}

function detectVerifyCommand(root) {
  const configPath = join(root, ".cursor/stop-verify.json");
  if (existsSync(configPath)) {
    let config;
    try {
      config = readJson(configPath);
    } catch (error) {
      return { error: `.cursor/stop-verify.json is invalid JSON: ${error.message}` };
    }
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      return { error: ".cursor/stop-verify.json must be a JSON object with a command string." };
    }
    if (typeof config.command !== "string" || config.command.trim().length === 0) {
      return { error: ".cursor/stop-verify.json needs a non-empty command string." };
    }
    return { command: config.command };
  }
  if (miseDefinesVerify(root)) {
    return { command: "mise run verify" };
  }
  if (npmDefinesVerify(root)) {
    return { command: "npm run verify" };
  }
  return { command: null };
}

function outputTail(text) {
  const trimmed = text.replace(/\s+$/u, "");
  if (trimmed.length <= OUTPUT_TAIL_CHARS) {
    return trimmed;
  }
  return trimmed.slice(-OUTPUT_TAIL_CHARS);
}

function runVerify(root, command) {
  return spawnSync(command, {
    cwd: root,
    encoding: "utf8",
    shell: true,
    timeout: VERIFY_TIMEOUT_MS,
    env: {
      ...process.env,
      [RECURSION_ENV]: "1",
    },
  });
}

function main() {
  if (process.env[RECURSION_ENV] === "1") {
    allowStop();
    return;
  }

  const payload = parsePayload(readStdin());
  if (!payload) {
    allowStop();
    return;
  }

  if (payload.status !== "completed") {
    allowStop();
    return;
  }

  const loopCount = Number(payload.loop_count ?? 0);
  if (!Number.isFinite(loopCount) || loopCount >= LOOP_LIMIT) {
    allowStop();
    return;
  }

  const root = workspaceRoot(payload);
  if (!hasWorkToVerify(root)) {
    allowStop();
    return;
  }

  const detected = detectVerifyCommand(root);
  if (detected.error) {
    followUp(
      `${detected.error} Fix the file or remove it, then stop again.`,
    );
    return;
  }
  if (!detected.command) {
    allowStop();
    return;
  }

  const result = runVerify(root, detected.command);
  if (result.status === 0) {
    allowStop();
    return;
  }

  const combined = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const tail = outputTail(combined) || "(no output)";
  const reason =
    result.error && result.error.code === "ETIMEDOUT"
      ? `timed out after ${VERIFY_TIMEOUT_MS / 1000}s`
      : `exited ${result.status ?? "without a status"}`;
  followUp(
    `Verification failed: \`${detected.command}\` ${reason}. Fix the failures, then stop again.\n\n${tail}`,
  );
}

main();
