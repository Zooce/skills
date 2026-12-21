import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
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

function runHook(root, payload, extraEnv = {}) {
  const env = { ...process.env, CURSOR_PROJECT_DIR: root, ...extraEnv };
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

function parseStdout(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

afterEach(() => {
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
});

describe("verify-stop script mode", () => {
  it("is executable", () => {
    const result = spawnSync("test", ["-x", hookScript]);
    assert.equal(result.status, 0);
  });
});
