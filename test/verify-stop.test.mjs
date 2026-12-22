import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const hookScript = join(repoRoot, "hooks/verify-stop.mjs");
const temps = [];
const stateDirs = new Map();

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "zooce-stop-"));
  temps.push(root);
  git(root, ["init", "-b", "main"]);
  git(root, ["config", "user.email", "hooks@example.com"]);
  git(root, ["config", "user.name", "Hook Test"]);
  writeFileSync(join(root, "README.md"), "fixture\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-m", "init"]);
  return root;
}

function stateDirFor(root) {
  let dir = stateDirs.get(root);
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), "zooce-stop-state-"));
    stateDirs.set(root, dir);
    temps.push(dir);
  }
  return dir;
}

function trackingCommand(exitCode) {
  const failureLog = exitCode === 0 ? "" : "console.error('verify-ran'); ";
  return `node -e "require('fs').appendFileSync(process.env.VERIFY_MARKER, 'ran\\n'); ${failureLog}process.exit(${exitCode})"`;
}

function markerCount(path) {
  if (!existsSync(path)) {
    return 0;
  }
  return readFileSync(path, "utf8").split("\n").filter(Boolean).length;
}

function commitVerifyCommand(root, exitCode) {
  mkdirSync(join(root, ".cursor"));
  writeJson(join(root, ".cursor/stop-verify.json"), {
    command: trackingCommand(exitCode),
  });
  git(root, ["add", ".cursor/stop-verify.json"]);
  git(root, ["commit", "-m", "verify command"]);
}

function runHook(root, payload, extraEnv = {}) {
  const env = {
    ...process.env,
    CURSOR_PROJECT_DIR: root,
    ZOOCE_STOP_VERIFY_STATE_DIR: stateDirFor(root),
    ...extraEnv,
  };
  delete env.ZOOCE_STOP_VERIFY_RUNNING;
  if (extraEnv.ZOOCE_STOP_VERIFY_RUNNING) {
    env.ZOOCE_STOP_VERIFY_RUNNING = extraEnv.ZOOCE_STOP_VERIFY_RUNNING;
  }
  return spawnSync(process.execPath, [hookScript], {
    cwd: root,
    encoding: "utf8",
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env,
  });
}

function promptPayload(conversationId, generationId) {
  return {
    hook_event_name: "beforeSubmitPrompt",
    conversation_id: conversationId,
    generation_id: generationId,
    prompt: "continue",
  };
}

function stopPayload(conversationId, generationId, extra = {}) {
  return {
    hook_event_name: "stop",
    status: "completed",
    loop_count: 0,
    conversation_id: conversationId,
    generation_id: generationId,
    ...extra,
  };
}

function parseStdout(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

afterEach(() => {
  stateDirs.clear();
  while (temps.length > 0) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
});

describe("verify-stop hook", () => {
  it("allows stop when status is aborted", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    writeJson(join(root, "package.json"), {
      scripts: { verify: "node -e \"process.exit(1)\"" },
    });
    const body = parseStdout(
      runHook(root, { status: "aborted", loop_count: 0 }),
    );
    assert.deepEqual(body, {});
  });

  it("allows stop when status is error", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    writeJson(join(root, "package.json"), {
      scripts: { verify: "node -e \"process.exit(1)\"" },
    });
    const body = parseStdout(runHook(root, { status: "error", loop_count: 0 }));
    assert.deepEqual(body, {});
  });

  it("allows stop when the working tree is clean on the default branch", () => {
    const root = makeRepo();
    writeJson(join(root, "package.json"), {
      scripts: { verify: "node -e \"process.exit(1)\"" },
    });
    git(root, ["add", "package.json"]);
    git(root, ["commit", "-m", "add package"]);
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.deepEqual(body, {});
  });

  it("allows stop when verification passes", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"process.exit(0)\"",
    });
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.deepEqual(body, {});
  });

  it("returns followup_message with the failing output tail", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"console.error('verify-broke'); process.exit(1)\"",
    });
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.equal(typeof body.followup_message, "string");
    assert.match(body.followup_message, /Verification failed/);
    assert.match(body.followup_message, /verify-broke/);
  });

  it("allows stop when no verification command exists", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.deepEqual(body, {});
  });

  it("detects a mise verify task", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    writeFileSync(
      join(root, "mise.toml"),
      "[tasks.verify]\nrun = \"node -e \\\"console.error('mise-verify-ran'); process.exit(1)\\\"\"\n",
    );
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.match(body.followup_message, /mise run verify/);
  });

  it("verifies committed branch changes with a clean working tree", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"console.error('branch-verify'); process.exit(1)\"",
    });
    git(root, ["add", ".cursor/stop-verify.json"]);
    git(root, ["commit", "-m", "config"]);
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }),
    );
    assert.match(body.followup_message, /branch-verify/);
  });

  it("allows stop when loop_count has reached the limit", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"process.exit(1)\"",
    });
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 2 }),
    );
    assert.deepEqual(body, {});
  });

  it("allows stop when the recursion guard is set", () => {
    const root = makeRepo();
    writeFileSync(join(root, "dirty.txt"), "change\n");
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"process.exit(1)\"",
    });
    const body = parseStdout(
      runHook(
        root,
        { status: "completed", loop_count: 0 },
        { ZOOCE_STOP_VERIFY_RUNNING: "1" },
      ),
    );
    assert.deepEqual(body, {});
  });

  it("allows stop when stdin is not JSON", () => {
    const root = makeRepo();
    const body = parseStdout(runHook(root, "not-json"));
    assert.deepEqual(body, {});
  });

  it("finds a nested git repo when the workspace root is not a git repo", () => {
    const workspace = mkdtempSync(join(tmpdir(), "zooce-workspace-"));
    temps.push(workspace);
    const root = join(workspace, "repos", "app");
    mkdirSync(root, { recursive: true });
    git(root, ["init", "-b", "main"]);
    git(root, ["config", "user.email", "hooks@example.com"]);
    git(root, ["config", "user.name", "Hook Test"]);
    writeFileSync(join(root, "README.md"), "fixture\n");
    git(root, ["add", "README.md"]);
    git(root, ["commit", "-m", "init"]);
    writeFileSync(join(root, "dirty.txt"), "change\n");
    mkdirSync(join(root, ".cursor"));
    writeJson(join(root, ".cursor/stop-verify.json"), {
      command: "node -e \"console.error('nested-verify'); process.exit(1)\"",
    });
    const env = { ...process.env, CURSOR_PROJECT_DIR: workspace };
    delete env.ZOOCE_STOP_VERIFY_RUNNING;
    const result = spawnSync(process.execPath, [hookScript], {
      cwd: workspace,
      encoding: "utf8",
      input: JSON.stringify({
        status: "completed",
        loop_count: 0,
        workspace_roots: [workspace],
      }),
      env,
    });
    const body = parseStdout(result);
    assert.match(body.followup_message, /nested-verify/);
  });

  it("skips verification on a clean feature branch when the turn created no commits", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    commitVerifyCommand(root, 1);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    const started = parseStdout(
      runHook(root, promptPayload("conv-noop", "gen-1"), env),
    );
    assert.deepEqual(started, { continue: true });
    const body = parseStdout(
      runHook(root, stopPayload("conv-noop", "gen-1"), env),
    );
    assert.deepEqual(body, {});
    assert.equal(markerCount(marker), 0);
  });

  it("verifies a commit created during the turn and skips a later wake at that head", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    commitVerifyCommand(root, 0);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    parseStdout(runHook(root, promptPayload("conv-work", "gen-1"), env));
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    const first = parseStdout(
      runHook(root, stopPayload("conv-work", "gen-1"), env),
    );
    assert.deepEqual(first, {});
    assert.equal(markerCount(marker), 1);
    parseStdout(runHook(root, promptPayload("conv-work", "gen-2"), env));
    const second = parseStdout(
      runHook(root, stopPayload("conv-work", "gen-2"), env),
    );
    assert.deepEqual(second, {});
    assert.equal(markerCount(marker), 1);
    const otherConversation = parseStdout(
      runHook(root, stopPayload("conv-later", "gen-3"), env),
    );
    assert.deepEqual(otherConversation, {});
    assert.equal(markerCount(marker), 1);
  });

  it("verifies commits that landed after the recorded HEAD before the next prompt", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    commitVerifyCommand(root, 1);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    parseStdout(runHook(root, promptPayload("conv-gap", "gen-1"), env));
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    const aborted = parseStdout(
      runHook(root, stopPayload("conv-gap", "gen-1", { status: "aborted" }), env),
    );
    assert.deepEqual(aborted, {});
    assert.equal(markerCount(marker), 0);
    parseStdout(runHook(root, promptPayload("conv-gap", "gen-2"), env));
    parseStdout(runHook(root, promptPayload("conv-gap", "gen-3"), env));
    const body = parseStdout(
      runHook(root, stopPayload("conv-gap", "gen-3"), env),
    );
    assert.match(body.followup_message, /verify-ran/);
    assert.equal(markerCount(marker), 1);
  });

  it("verifies uncommitted changes when the turn created no commits", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    commitVerifyCommand(root, 1);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    parseStdout(runHook(root, promptPayload("conv-dirty", "gen-1"), env));
    writeFileSync(join(root, "dirty.txt"), "change\n");
    const body = parseStdout(
      runHook(root, stopPayload("conv-dirty", "gen-1"), env),
    );
    assert.match(body.followup_message, /verify-ran/);
    assert.equal(markerCount(marker), 1);
  });

  it("returns followup_message when verification fails for a commit created during the turn", () => {
    const root = makeRepo();
    git(root, ["checkout", "-b", "feature"]);
    commitVerifyCommand(root, 1);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    parseStdout(runHook(root, promptPayload("conv-fail", "gen-1"), env));
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    const body = parseStdout(
      runHook(root, stopPayload("conv-fail", "gen-1"), env),
    );
    assert.match(body.followup_message, /Verification failed/);
    assert.match(body.followup_message, /verify-ran/);
    assert.equal(markerCount(marker), 1);
    const again = parseStdout(
      runHook(root, stopPayload("conv-fail", "gen-2"), env),
    );
    assert.deepEqual(again, {});
    assert.equal(markerCount(marker), 1);
  });

  it("skips verification when the feature tip is already in the remote base", () => {
    const root = makeRepo();
    const remote = mkdtempSync(join(tmpdir(), "zooce-remote-"));
    temps.push(remote);
    git(remote, ["init", "-b", "main", "--bare"]);
    git(root, ["remote", "add", "origin", remote]);
    git(root, ["push", "origin", "main"]);
    git(root, ["remote", "set-head", "origin", "main"]);
    git(root, ["checkout", "-b", "feature"]);
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    commitVerifyCommand(root, 1);
    git(root, ["push", "origin", "feature:main"]);
    git(root, ["fetch", "origin"]);
    const marker = join(stateDirFor(root), "marker.txt");
    const body = parseStdout(
      runHook(root, { status: "completed", loop_count: 0 }, { VERIFY_MARKER: marker }),
    );
    assert.deepEqual(body, {});
    assert.equal(markerCount(marker), 0);
  });

  it("verifies a new commit on a branch whose previous tip is already merged", () => {
    const root = makeRepo();
    const remote = mkdtempSync(join(tmpdir(), "zooce-remote-"));
    temps.push(remote);
    git(remote, ["init", "-b", "main", "--bare"]);
    git(root, ["remote", "add", "origin", remote]);
    git(root, ["push", "origin", "main"]);
    git(root, ["remote", "set-head", "origin", "main"]);
    git(root, ["checkout", "-b", "feature"]);
    writeFileSync(join(root, "feature.txt"), "work\n");
    git(root, ["add", "feature.txt"]);
    git(root, ["commit", "-m", "feature"]);
    commitVerifyCommand(root, 1);
    git(root, ["push", "origin", "feature:main"]);
    git(root, ["fetch", "origin"]);
    const marker = join(stateDirFor(root), "marker.txt");
    const env = { VERIFY_MARKER: marker };
    parseStdout(runHook(root, promptPayload("conv-merged", "gen-1"), env));
    writeFileSync(join(root, "again.txt"), "more\n");
    git(root, ["add", "again.txt"]);
    git(root, ["commit", "-m", "again"]);
    const body = parseStdout(
      runHook(root, stopPayload("conv-merged", "gen-1"), env),
    );
    assert.match(body.followup_message, /verify-ran/);
    assert.equal(markerCount(marker), 1);
  });
});

describe("verify-stop script mode", () => {
  it("is executable", () => {
    const result = spawnSync("test", ["-x", hookScript]);
    assert.equal(result.status, 0);
  });

  it("records HEAD from beforeSubmitPrompt in both hook manifests", () => {
    for (const rel of ["hooks/hooks.json", ".cursor/hooks.json"]) {
      const manifest = JSON.parse(readFileSync(join(repoRoot, rel), "utf8"));
      const commands = manifest.hooks.beforeSubmitPrompt.map((hook) => hook.command);
      assert.ok(commands.some((command) => command.includes("verify-stop.mjs")));
    }
  });
});
