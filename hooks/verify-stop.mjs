#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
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

function headSha(root) {
  const result = git(root, ["rev-parse", "HEAD"]);
  if (result.status !== 0) {
    return null;
  }
  const sha = result.stdout.trim();
  return /^[0-9a-f]{40}$/i.test(sha) ? sha : null;
}

function currentBranch(root) {
  const result = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (result.status !== 0) {
    return null;
  }
  const name = result.stdout.trim();
  if (!name || name === "HEAD") {
    return null;
  }
  return name;
}

function remoteBaseRef(root) {
  const originHead = git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  if (originHead.status === 0) {
    const ref = originHead.stdout.trim();
    if (ref.startsWith("refs/remotes/origin/")) {
      return ref;
    }
  }
  for (const name of ["origin/main", "origin/master"]) {
    if (git(root, ["rev-parse", "--verify", "--quiet", name]).status === 0) {
      return name;
    }
  }
  return null;
}

function onDefaultBranch(root) {
  const current = currentBranch(root);
  const base = defaultBranch(root);
  if (!current || !base) {
    return false;
  }
  if (current === base) {
    return true;
  }
  const remotePrefix = "origin/";
  return base.startsWith(remotePrefix) && current === base.slice(remotePrefix.length);
}

function mergedIntoBase(root, head) {
  if (onDefaultBranch(root)) {
    return false;
  }
  const refs = new Set();
  const base = defaultBranch(root);
  if (base) {
    refs.add(base);
  }
  const remote = remoteBaseRef(root);
  if (remote) {
    refs.add(remote);
  }
  for (const ref of refs) {
    if (git(root, ["merge-base", "--is-ancestor", head, ref]).status === 0) {
      return true;
    }
  }
  return false;
}

function stringField(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function copyRecord(value) {
  const out = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return out;
  }
  for (const key of Object.keys(value)) {
    out[key] = value[key];
  }
  return out;
}

function emptyState() {
  return {
    seen: Object.create(null),
    verified: Object.create(null),
  };
}

function statePath(root) {
  const override = stringField(process.env.ZOOCE_STOP_VERIFY_STATE_DIR);
  const dir = override || join(tmpdir(), "zooce-verify-stop");
  mkdirSync(dir, { recursive: true });
  const key = createHash("sha256").update(resolve(root)).digest("hex").slice(0, 32);
  return join(dir, `${key}.json`);
}

function readState(root) {
  try {
    const parsed = JSON.parse(readFileSync(statePath(root), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return emptyState();
    }
    return {
      seen: copyRecord(parsed.seen),
      verified: copyRecord(parsed.verified),
    };
  } catch {
    return emptyState();
  }
}

function writeState(root, state) {
  try {
    const path = statePath(root);
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state)}\n`);
    renameSync(tmp, path);
  } catch {
    return;
  }
}

function rememberTurnStart(payload) {
  const conversationId = stringField(payload.conversation_id);
  if (conversationId) {
    for (const root of collectGitRoots(payload)) {
      const head = headSha(root);
      if (!head) {
        continue;
      }
      const state = readState(root);
      const previous = state.seen[conversationId];
      const pending =
        Boolean(previous) &&
        typeof previous === "object" &&
        !Array.isArray(previous) &&
        (previous.pending === true || previous.head !== head);
      state.seen[conversationId] = { head, pending };
      writeState(root, state);
    }
  }
  process.stdout.write(`${JSON.stringify({ continue: true })}\n`);
}

function rememberStop(root, payload, head, verified) {
  if (!head) {
    return;
  }
  const conversationId = stringField(payload.conversation_id);
  const state = readState(root);
  if (conversationId) {
    state.seen[conversationId] = { head, pending: false };
  }
  if (verified) {
    state.verified[head] = true;
  }
  if (conversationId || verified) {
    writeState(root, state);
  }
}

function treeStatus(root) {
  const result = git(root, ["status", "--porcelain"]);
  if (result.status !== 0) {
    return null;
  }
  return result.stdout;
}

function classify(root, payload) {
  const status = treeStatus(root);
  if (status === null) {
    return "skip";
  }
  if (status.trim().length > 0) {
    return "dirty";
  }
  const head = headSha(root);
  if (!head) {
    return "skip";
  }
  if (mergedIntoBase(root, head)) {
    return "skip";
  }
  const state = readState(root);
  if (state.verified[head] === true) {
    return "skip";
  }
  const conversationId = stringField(payload.conversation_id);
  if (conversationId) {
    const seen = state.seen[conversationId];
    if (
      seen &&
      typeof seen === "object" &&
      !Array.isArray(seen) &&
      typeof seen.head === "string"
    ) {
      if (seen.head !== head || seen.pending === true) {
        return "verify";
      }
      return "skip";
    }
  }
  const base = defaultBranch(root);
  if (!base) {
    return "skip";
  }
  const diff = git(root, ["diff", "--quiet", `${base}...HEAD`]);
  return diff.status === 1 ? "verify" : "skip";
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

  if (payload.hook_event_name === "beforeSubmitPrompt") {
    rememberTurnStart(payload);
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
    const kind = classify(root, payload);
    const head = headSha(root);
    if (kind === "skip") {
      rememberStop(root, payload, head, false);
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
    rememberStop(root, payload, head, false);
    const result = runVerify(root, detected.command);
    if (result.status === 0) {
      const after = treeStatus(root);
      if (head && after !== null && after.trim().length === 0) {
        rememberStop(root, payload, head, true);
      }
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
