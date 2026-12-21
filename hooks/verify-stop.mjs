#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

function git(root, args) {
  return spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
  });
}

function gitToplevel(dir) {
  if (!existsSync(dir)) {
    return null;
  }
  try {
    if (!statSync(dir).isDirectory()) {
      return null;
    }
  } catch {
    return null;
  }
  const result = git(dir, ["rev-parse", "--show-toplevel"]);
  if (result.status !== 0) {
    return null;
  }
  const top = result.stdout.trim();
  return top.length > 0 ? top : null;
}

function findGitRoots(start, depth, found) {
  const top = gitToplevel(start);
  if (top) {
    found.add(top);
    return;
  }
  if (depth <= 0 || !existsSync(start)) {
    return;
  }
  let entries;
  try {
    entries = readdirSync(start, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    if (entry.name === "node_modules" || entry.name === ".git") {
      continue;
    }
    findGitRoots(join(start, entry.name), depth - 1, found);
  }
}

function collectGitRoots(payload) {
  const starts = [process.cwd()];
  if (typeof process.env.CURSOR_PROJECT_DIR === "string" && process.env.CURSOR_PROJECT_DIR) {
    starts.push(process.env.CURSOR_PROJECT_DIR);
  }
  if (Array.isArray(payload.workspace_roots)) {
    for (const root of payload.workspace_roots) {
      if (typeof root === "string" && root.length > 0) {
        starts.push(root);
      }
    }
  }
  const found = new Set();
  for (const start of starts) {
    findGitRoots(resolve(start), 3, found);
  }
  return [...found];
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

  const roots = collectGitRoots(payload);
  const failures = [];
  for (const root of roots) {
    if (!hasWorkToVerify(root)) {
      continue;
    }
    const detected = detectVerifyCommand(root);
    if (detected.error) {
      failures.push(`${detected.error} Fix the file or remove it, then stop again.`);
      continue;
    }
    if (!detected.command) {
      continue;
    }
    const result = runVerify(root, detected.command);
    if (result.status === 0) {
      continue;
    }
    const combined = `${result.stdout ?? ""}${result.stderr ?? ""}`;
    const tail = outputTail(combined) || "(no output)";
    const reason =
      result.error && result.error.code === "ETIMEDOUT"
        ? `timed out after ${VERIFY_TIMEOUT_MS / 1000}s`
        : `exited ${result.status ?? "without a status"}`;
    failures.push(
      `Verification failed in ${root}: \`${detected.command}\` ${reason}. Fix the failures, then stop again.\n\n${tail}`,
    );
  }

  if (failures.length === 0) {
    allowStop();
    return;
  }
  followUp(failures.join("\n\n"));
}

main();
