#!/usr/bin/env node

import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { parse as parseYaml } from "yaml";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(scriptDir, "..");

const pluginNamePattern = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const skillNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const agentNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parseArgs(argv) {
  let root = defaultRoot;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Pass a directory after --root.');
      }
      root = resolve(value);
      i += 1;
    }
  }
  return { root };
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function isSafeRelativePath(value) {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }
  if (value.startsWith("http://") || value.startsWith("https://")) {
    return true;
  }
  if (value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value)) {
    return false;
  }
  const normalized = value.replace(/\\/g, "/");
  if (normalized.split("/").includes("..")) {
    return false;
  }
  return true;
}

function parseFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { error: "missing YAML frontmatter" };
  }
  const closingIndex = normalized.indexOf("\n---\n", 4);
  if (closingIndex === -1) {
    return { error: "unterminated YAML frontmatter" };
  }
  try {
    const data = parseYaml(normalized.slice(4, closingIndex));
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { error: "frontmatter must be a YAML mapping" };
    }
    return { data };
  } catch (error) {
    return { error: `invalid YAML frontmatter: ${error.message}` };
  }
}

function listSkillFiles(skillsDir) {
  if (!existsSync(skillsDir) || !statSync(skillsDir).isDirectory()) {
    return [];
  }
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(skillsDir, entry.name, "SKILL.md"))
    .filter((path) => existsSync(path));
}

function listAgentFiles(agentsDir) {
  if (!existsSync(agentsDir) || !statSync(agentsDir).isDirectory()) {
    return [];
  }
  return readdirSync(agentsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /\.(md|mdc|markdown)$/i.test(name))
    .map((name) => join(agentsDir, name));
}

function formatAjvErrors(validate) {
  return (validate.errors ?? []).map((err) => {
    const where = err.instancePath || "/";
    if (err.keyword === "additionalProperties") {
      return `${where}: ${err.message}: "${err.params.additionalProperty}". Remove the unknown key.`;
    }
    return `${where}: ${err.message}`;
  });
}

export function validatePluginRepo(root) {
  const errors = [];
  const fail = (message) => {
    errors.push(message);
  };

  const pluginSchema = loadJson(join(defaultRoot, "schemas/plugin.schema.json"));
  const marketplaceSchema = loadJson(
    join(defaultRoot, "schemas/marketplace.schema.json"),
  );
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  const validatePlugin = ajv.compile(pluginSchema);
  const validateMarketplace = ajv.compile(marketplaceSchema);

  const cursorPluginPath = join(root, ".cursor-plugin/plugin.json");
  const cursorMarketplacePath = join(root, ".cursor-plugin/marketplace.json");
  const claudePluginPath = join(root, ".claude-plugin/plugin.json");
  const claudeMarketplacePath = join(root, ".claude-plugin/marketplace.json");

  if (!existsSync(cursorPluginPath)) {
    fail(
      ".cursor-plugin/plugin.json is missing. Add the Grok Build plugin manifest.",
    );
  }
  if (!existsSync(cursorMarketplacePath)) {
    fail(
      ".cursor-plugin/marketplace.json is missing. Grok Build GitHub import needs this marketplace file.",
    );
  }
  if (!existsSync(claudePluginPath)) {
    fail(
      ".claude-plugin/plugin.json is missing. Keep the Claude Code plugin manifest.",
    );
  }
  if (!existsSync(claudeMarketplacePath)) {
    fail(
      ".claude-plugin/marketplace.json is missing. Claude Code and Grok CLI marketplace install need this file.",
    );
  }

  let cursorPlugin = null;
  if (existsSync(cursorPluginPath)) {
    try {
      cursorPlugin = loadJson(cursorPluginPath);
    } catch (error) {
      fail(`.cursor-plugin/plugin.json is invalid JSON: ${error.message}`);
    }
  }

  if (cursorPlugin && !validatePlugin(cursorPlugin)) {
    fail(".cursor-plugin/plugin.json failed plugin.schema.json:");
    for (const detail of formatAjvErrors(validatePlugin)) {
      fail(`  ${detail}`);
    }
  }

  if (cursorPlugin && typeof cursorPlugin.name === "string") {
    if (!pluginNamePattern.test(cursorPlugin.name)) {
      fail(
        `.cursor-plugin/plugin.json name "${cursorPlugin.name}" must be lowercase kebab-case.`,
      );
    }
  }

  let cursorMarketplace = null;
  if (existsSync(cursorMarketplacePath)) {
    try {
      cursorMarketplace = loadJson(cursorMarketplacePath);
    } catch (error) {
      fail(`.cursor-plugin/marketplace.json is invalid JSON: ${error.message}`);
    }
  }

  if (cursorMarketplace && !validateMarketplace(cursorMarketplace)) {
    fail(".cursor-plugin/marketplace.json failed marketplace.schema.json:");
    for (const detail of formatAjvErrors(validateMarketplace)) {
      fail(`  ${detail}`);
    }
  }

  if (cursorMarketplace) {
    if (
      !cursorMarketplace.owner ||
      typeof cursorMarketplace.owner.name !== "string" ||
      cursorMarketplace.owner.name.length === 0
    ) {
      fail(
        '.cursor-plugin/marketplace.json needs owner.name. The Grok Build plugins reference lists owner as required.',
      );
    }
    if (!Array.isArray(cursorMarketplace.plugins) || cursorMarketplace.plugins.length === 0) {
      fail(".cursor-plugin/marketplace.json plugins must be a non-empty array.");
    } else {
      const seen = new Set();
      for (const [index, entry] of cursorMarketplace.plugins.entries()) {
        const label = `plugins[${index}]`;
        if (!entry || typeof entry !== "object") {
          fail(`${label} must be an object.`);
          continue;
        }
        if (typeof entry.name === "string") {
          if (seen.has(entry.name)) {
            fail(`Duplicate marketplace plugin name "${entry.name}".`);
          }
          seen.add(entry.name);
        }
        if (typeof entry.source !== "string" || !isSafeRelativePath(entry.source)) {
          fail(
            `${label}.source "${entry.source}" must be a relative path without ".." or an absolute prefix.`,
          );
          continue;
        }
        const pluginDir = resolve(root, entry.source);
        if (!pluginDir.startsWith(resolve(root))) {
          fail(`${label}.source "${entry.source}" resolves outside the repository.`);
          continue;
        }
        if (!existsSync(pluginDir) || !statSync(pluginDir).isDirectory()) {
          fail(`${label}.source "${entry.source}" is not a directory.`);
          continue;
        }
        const nestedManifest = join(pluginDir, ".cursor-plugin/plugin.json");
        if (!existsSync(nestedManifest)) {
          fail(
            `${label}.source "${entry.source}" is missing .cursor-plugin/plugin.json.`,
          );
          continue;
        }
        const nested = loadJson(nestedManifest);
        if (nested.name !== entry.name) {
          fail(
            `Marketplace plugin "${entry.name}" does not match plugin.json name "${nested.name}".`,
          );
        }
        if (
          resolve(nestedManifest) !== resolve(cursorPluginPath) &&
          !validatePlugin(nested)
        ) {
          fail(
            `${label}.source "${entry.source}" plugin.json failed plugin.schema.json:`,
          );
          for (const detail of formatAjvErrors(validatePlugin)) {
            fail(`  ${detail}`);
          }
        }
      }
    }
  }

  let claudePlugin = null;
  if (existsSync(claudePluginPath)) {
    try {
      claudePlugin = loadJson(claudePluginPath);
    } catch (error) {
      fail(`.claude-plugin/plugin.json is invalid JSON: ${error.message}`);
    }
  }
  if (claudePlugin) {
    if (typeof claudePlugin.name !== "string" || !pluginNamePattern.test(claudePlugin.name)) {
      fail(".claude-plugin/plugin.json needs a lowercase kebab-case name.");
    }
    if (cursorPlugin && claudePlugin.name !== cursorPlugin.name) {
      fail(
        `.claude-plugin/plugin.json name "${claudePlugin.name}" must match .cursor-plugin/plugin.json name "${cursorPlugin.name}".`,
      );
    }
  }

  let claudeMarketplace = null;
  if (existsSync(claudeMarketplacePath)) {
    try {
      claudeMarketplace = loadJson(claudeMarketplacePath);
    } catch (error) {
      fail(`.claude-plugin/marketplace.json is invalid JSON: ${error.message}`);
    }
  }
  if (claudeMarketplace) {
    if (typeof claudeMarketplace.name !== "string" || claudeMarketplace.name.length === 0) {
      fail(".claude-plugin/marketplace.json needs a name.");
    }
    if (
      !claudeMarketplace.owner ||
      typeof claudeMarketplace.owner.name !== "string" ||
      claudeMarketplace.owner.name.length === 0
    ) {
      fail(".claude-plugin/marketplace.json needs owner.name.");
    }
    if (!Array.isArray(claudeMarketplace.plugins) || claudeMarketplace.plugins.length === 0) {
      fail(".claude-plugin/marketplace.json plugins must be a non-empty array.");
    } else {
      for (const [index, entry] of claudeMarketplace.plugins.entries()) {
        const label = `.claude-plugin plugins[${index}]`;
        if (!entry || typeof entry !== "object") {
          fail(`${label} must be an object.`);
          continue;
        }
        if (typeof entry.name !== "string" || entry.name.length === 0) {
          fail(`${label} needs a name.`);
        }
        if (typeof entry.source !== "string" || !entry.source.startsWith("./")) {
          fail(
            `${label}.source must start with "./". Claude Code marketplace validation rejects a relative source without that prefix.`,
          );
          continue;
        }
        if (!isSafeRelativePath(entry.source)) {
          fail(`${label}.source "${entry.source}" is not a safe relative path.`);
          continue;
        }
        const pluginDir = resolve(root, entry.source);
        const nested = join(pluginDir, ".claude-plugin/plugin.json");
        if (!existsSync(nested)) {
          fail(`${label}.source "${entry.source}" is missing .claude-plugin/plugin.json.`);
          continue;
        }
        const nestedPlugin = loadJson(nested);
        if (nestedPlugin.name !== entry.name) {
          fail(
            `${label} name "${entry.name}" must match .claude-plugin/plugin.json name "${nestedPlugin.name}".`,
          );
        }
      }
    }
  }

  const versions = [
    cursorPlugin?.version,
    claudePlugin?.version,
  ].filter((value) => value !== undefined);
  if (new Set(versions).size > 1) {
    fail(
      `Manifest versions differ: cursor=${cursorPlugin?.version} claude=${claudePlugin?.version}. Keep them equal.`,
    );
  }

  const skillFiles = listSkillFiles(join(root, "skills"));
  if (skillFiles.length === 0) {
    fail("skills/ has no SKILL.md files.");
  }
  for (const skillFile of skillFiles) {
    const folder = skillFile.split("/").at(-2);
    const rel = relative(root, skillFile);
    const parsed = parseFrontmatter(readFileSync(skillFile, "utf8"));
    if (parsed.error) {
      fail(`${rel}: ${parsed.error}. Add YAML frontmatter with name and description.`);
      continue;
    }
    const { name, description } = parsed.data;
    if (typeof name !== "string" || name.length === 0) {
      fail(`${rel}: missing name. Set name to the skill folder name.`);
    } else {
      if (!skillNamePattern.test(name)) {
        fail(
          `${rel}: name "${name}" must use lowercase letters, numbers, and hyphens only.`,
        );
      }
      if (name !== folder) {
        fail(`${rel}: name "${name}" must match the parent folder "${folder}".`);
      }
    }
    if (typeof description !== "string" || description.trim().length === 0) {
      fail(`${rel}: missing description.`);
    }
    if (
      parsed.data["disable-model-invocation"] !== undefined &&
      typeof parsed.data["disable-model-invocation"] !== "boolean"
    ) {
      fail(`${rel}: disable-model-invocation must be a boolean.`);
    }
  }

  validateHooksManifest(root, "hooks/hooks.json", { plugin: true }, fail);
  validateHooksManifest(root, ".cursor/hooks.json", { plugin: false }, fail);
  validateStopVerifyConfig(root, fail);

  const agentFiles = listAgentFiles(join(root, "agents"));
  for (const agentFile of agentFiles) {
    const rel = relative(root, agentFile);
    const stem = agentFile.split("/").at(-1).replace(/\.(md|mdc|markdown)$/i, "");
    const parsed = parseFrontmatter(readFileSync(agentFile, "utf8"));
    if (parsed.error) {
      fail(`${rel}: ${parsed.error}. Add YAML frontmatter with name and description.`);
      continue;
    }
    const { name, description, model, readonly } = parsed.data;
    if (typeof name !== "string" || name.length === 0) {
      fail(`${rel}: missing name. Set name to the agent file name.`);
    } else {
      if (!agentNamePattern.test(name)) {
        fail(`${rel}: name "${name}" must be lowercase kebab-case.`);
      }
      if (name !== stem) {
        fail(`${rel}: name "${name}" must match the file name "${stem}".`);
      }
    }
    if (typeof description !== "string" || description.trim().length === 0) {
      fail(`${rel}: missing description.`);
    }
    if (model !== undefined && typeof model !== "string") {
      fail(`${rel}: model must be a string.`);
    }
    if (readonly !== undefined && typeof readonly !== "boolean") {
      fail(`${rel}: readonly must be a boolean.`);
    }
  }

  return errors;
}

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function hookScriptPath(root, command, plugin) {
  if (typeof command !== "string" || command.length === 0) {
    return null;
  }
  const pluginMatch = command.match(/\$\{CURSOR_PLUGIN_ROOT\}\/([^"'\s]+)/);
  if (pluginMatch) {
    return join(root, pluginMatch[1]);
  }
  const relativeMatch = command.match(/(?:^|\s)(?:node|bash|sh)\s+("?)([^"'\s]+)\1/);
  if (relativeMatch) {
    return join(root, relativeMatch[2]);
  }
  if (!plugin && !command.includes(" ")) {
    return join(root, command);
  }
  return null;
}

function validateHooksManifest(root, relPath, options, fail) {
  const path = join(root, relPath);
  if (!existsSync(path)) {
    return;
  }
  let manifest;
  try {
    manifest = loadJson(path);
  } catch (error) {
    fail(`${relPath} is invalid JSON: ${error.message}`);
    return;
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    fail(`${relPath} must be a JSON object.`);
    return;
  }
  if (manifest.version !== 1) {
    fail(`${relPath} version must be 1.`);
  }
  if (!manifest.hooks || typeof manifest.hooks !== "object" || Array.isArray(manifest.hooks)) {
    fail(`${relPath} needs a hooks object.`);
    return;
  }
  const stopHooks = manifest.hooks.stop;
  if (!Array.isArray(stopHooks) || stopHooks.length === 0) {
    fail(`${relPath} needs a non-empty hooks.stop array.`);
    return;
  }
  for (const [index, hook] of stopHooks.entries()) {
    const label = `${relPath} hooks.stop[${index}]`;
    if (!hook || typeof hook !== "object" || Array.isArray(hook)) {
      fail(`${label} must be an object.`);
      continue;
    }
    if (typeof hook.command !== "string" || hook.command.trim().length === 0) {
      fail(`${label} needs a command string.`);
      continue;
    }
    if (options.plugin && !hook.command.includes("${CURSOR_PLUGIN_ROOT}")) {
      fail(
        `${label} command must include \${CURSOR_PLUGIN_ROOT}. Plugin stop hooks run from the workspace root.`,
      );
    }
    if (hook.loop_limit !== 2 && hook.loop_limit !== 3) {
      fail(`${label} loop_limit must be 2 or 3.`);
    }
    if (hook.timeout !== undefined && (typeof hook.timeout !== "number" || hook.timeout <= 0)) {
      fail(`${label} timeout must be a positive number of seconds.`);
    }
    const scriptPath = hookScriptPath(root, hook.command, options.plugin);
    if (!scriptPath) {
      fail(`${label} command must name a script path.`);
      continue;
    }
    if (!existsSync(scriptPath)) {
      fail(`${label} script is missing: ${relative(root, scriptPath)}`);
      continue;
    }
    if (!isExecutable(scriptPath)) {
      fail(`${relative(root, scriptPath)} must be executable.`);
    }
  }
}

function validateStopVerifyConfig(root, fail) {
  const path = join(root, ".cursor/stop-verify.json");
  if (!existsSync(path)) {
    return;
  }
  let config;
  try {
    config = loadJson(path);
  } catch (error) {
    fail(`.cursor/stop-verify.json is invalid JSON: ${error.message}`);
    return;
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    fail(".cursor/stop-verify.json must be a JSON object.");
    return;
  }
  if (typeof config.command !== "string" || config.command.trim().length === 0) {
    fail(".cursor/stop-verify.json needs a non-empty command string.");
  }
}

function main() {
  const { root } = parseArgs(process.argv.slice(2));
  const errors = validatePluginRepo(root);
  if (errors.length > 0) {
    console.error("Validation failed:");
    for (const error of errors) {
      console.error(`- ${error}`);
    }
    process.exit(1);
  }
  console.log("Validation passed.");
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
