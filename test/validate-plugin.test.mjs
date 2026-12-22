import { spawnSync } from "node:child_process";
import {
  chmodSync,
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
const validator = join(repoRoot, "scripts/validate-plugin.mjs");
const temps = [];

function runValidator(root) {
  return spawnSync(process.execPath, [validator, "--root", root], {
    encoding: "utf8",
  });
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function makeValidFixture() {
  const root = mkdtempSync(join(tmpdir(), "zooce-plugin-"));
  temps.push(root);
  mkdirSync(join(root, ".cursor-plugin"));
  mkdirSync(join(root, "skills/demo-skill"), { recursive: true });
  mkdirSync(join(root, "agents"));
  writeJson(join(root, ".cursor-plugin/plugin.json"), {
    name: "zooce",
    version: "1.0.0",
    description: "Personal skills.",
    author: { name: "Zooce" },
  });
  writeJson(join(root, ".cursor-plugin/marketplace.json"), {
    name: "zooce",
    owner: { name: "Zooce" },
    plugins: [{ name: "zooce", source: "./", description: "Personal skills." }],
  });
  writeFileSync(
    join(root, "skills/demo-skill/SKILL.md"),
    "---\nname: demo-skill\ndescription: A demo skill.\n---\n\n# Demo\n",
  );
  writeFileSync(
    join(root, "agents/code-reviewer.md"),
    "---\nname: code-reviewer\ndescription: Review a change.\nmodel: inherit\nreadonly: true\n---\n\n# Reviewer\n",
  );
  return root;
}

afterEach(() => {
  while (temps.length > 0) {
    rmSync(temps.pop(), { recursive: true, force: true });
  }
});

describe("validate-plugin", () => {
  it("passes on the Zooce/skills repository", () => {
    const result = runValidator(repoRoot);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Validation passed/);
  });

  it("passes on a minimal valid fixture with source ./", () => {
    const result = runValidator(makeValidFixture());
    assert.equal(result.status, 0, result.stderr);
  });

  it("rejects a reintroduced .claude-plugin directory", () => {
    const root = makeValidFixture();
    mkdirSync(join(root, ".claude-plugin"));
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /\.claude-plugin\//);
    assert.match(result.stderr, /Zooce\/skills ships \.cursor-plugin\/ only/);
  });

  it("rejects an unknown plugin.json key", () => {
    const root = makeValidFixture();
    const path = join(root, ".cursor-plugin/plugin.json");
    const plugin = JSON.parse(readFileSync(path, "utf8"));
    plugin.unknown = true;
    writeJson(path, plugin);
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unknown/);
    assert.match(result.stderr, /Remove the unknown key/);
  });

  it("rejects a marketplace source that walks out of the repo", () => {
    const root = makeValidFixture();
    const path = join(root, ".cursor-plugin/marketplace.json");
    const marketplace = JSON.parse(readFileSync(path, "utf8"));
    marketplace.plugins[0].source = "../outside";
    writeJson(path, marketplace);
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /\.\./);
  });

  it("rejects a skill whose name does not match its folder", () => {
    const root = makeValidFixture();
    writeFileSync(
      join(root, "skills/demo-skill/SKILL.md"),
      "---\nname: other-skill\ndescription: A demo skill.\n---\n\n# Demo\n",
    );
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must match the parent folder/);
  });

  it("rejects a skill with no description", () => {
    const root = makeValidFixture();
    writeFileSync(
      join(root, "skills/demo-skill/SKILL.md"),
      "---\nname: demo-skill\n---\n\n# Demo\n",
    );
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /missing description/);
  });

  it("rejects an agent with broken frontmatter", () => {
    const root = makeValidFixture();
    writeFileSync(join(root, "agents/code-reviewer.md"), "# Reviewer\n");
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /missing YAML frontmatter/);
  });

  it("rejects a plugin stop hook that omits CURSOR_PLUGIN_ROOT", () => {
    const root = makeValidFixture();
    mkdirSync(join(root, "hooks"));
    writeJson(join(root, "hooks/hooks.json"), {
      version: 1,
      hooks: {
        stop: [{ command: "node hooks/verify-stop.mjs", loop_limit: 2 }],
      },
    });
    writeFileSync(join(root, "hooks/verify-stop.mjs"), "#!/usr/bin/env node\n");
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CURSOR_PLUGIN_ROOT/);
  });

  it("rejects a stop hook script that is not executable", () => {
    const root = makeValidFixture();
    mkdirSync(join(root, "hooks"));
    writeJson(join(root, "hooks/hooks.json"), {
      version: 1,
      hooks: {
        stop: [
          {
            command: 'node "${CURSOR_PLUGIN_ROOT}/hooks/verify-stop.mjs"',
            loop_limit: 2,
          },
        ],
      },
    });
    writeFileSync(join(root, "hooks/verify-stop.mjs"), "#!/usr/bin/env node\n");
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /must be executable/);
  });

  it("rejects a verify-stop hook that does not record HEAD before the turn", () => {
    const root = makeValidFixture();
    mkdirSync(join(root, "hooks"));
    writeJson(join(root, "hooks/hooks.json"), {
      version: 1,
      hooks: {
        stop: [
          {
            command: 'node "${CURSOR_PLUGIN_ROOT}/hooks/verify-stop.mjs"',
            loop_limit: 2,
          },
        ],
      },
    });
    const script = join(root, "hooks/verify-stop.mjs");
    writeFileSync(script, "#!/usr/bin/env node\n");
    chmodSync(script, 0o755);
    const result = runValidator(root);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /beforeSubmitPrompt/);
  });
});

describe("official schema copies", () => {
  it("keeps the vendored plugin schema additionalProperties false", () => {
    const schema = JSON.parse(
      readFileSync(join(repoRoot, "schemas/plugin.schema.json"), "utf8"),
    );
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, ["name"]);
  });
});
