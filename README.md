# zooce

Skills for Grok, Codex, and Antigravity, plus the Grok Build plugin. Each skill is a `SKILL.md`. The `code-reviewer` agent reviews a branch before it becomes a pull request. The marketplace has the same name.

## Agents

| Agent | Description |
| ----- | ----------- |
| [code-reviewer](./agents/code-reviewer.md) | Read-only review of the current branch against the target branch and the task. Runs before a pull request, for every target branch. Reports Act On findings, a verdict, and a risk. |

## Rules

| Rule | Description |
| ---- | ----------- |
| [ai-use](./rules/ai-use.mdc) | Keep restricted data out of AI tools, and disclose AI output when a service requires it. |
| [fix-gaps-before-done](./rules/fix-gaps-before-done.mdc) | Fix gaps in the change you are shipping before you report the result. |
| [review-before-pr](./rules/review-before-pr.mdc) | Launch `code-reviewer` before pushing a change that will become a pull request, for every target branch. |

## Skills

| Skill | Description |
| ----- | ----------- |
| [principles](./skills/principles/) | Make a small safe slice, prove the work, design from the data with no code comments (put decisions and reasoning in commit messages), and keep writing short without dropping meaning. |
| [design-principles](./skills/design-principles/) | Apply the project's durable decision principles when choosing among designs, scoping a change, or resolving a trade-off. |
| [project-goals](./skills/project-goals/) | State how success is measured for the project and for each subsystem. |
| [empirical-research](./skills/empirical-research/) | Research a new ask or idea against the project's principles and goals, and check the conclusion with evidence. |
| [fix-it-for-good](./skills/fix-it-for-good/) | When an agent is corrected or a problem recurs, find the repeated mistake types and apply the strongest skill that can stop each one. |
| [design-it-out](./skills/design-it-out/) | Change the code so a failure cannot be written again, and delete the old examples agents would copy. |
| [catch-it-statically](./skills/catch-it-statically/) | Add a check that fails on a past mistake and says what to do instead. |
| [catch-with-a-proof](./skills/catch-with-a-proof/) | Add a proof that agents run with one mise command: drive the running app, a property test, or a formal check. |
| [fix-a-judgment](./skills/fix-a-judgment/) | Write a rule only for a decision that needs judgment, and delete rules that a check or proof now enforces. |
| [learn-from-review](./skills/learn-from-review/) | Move each reviewer catch into a code change, a check, a proof, or a written rule, and give reviewers evidence instead of a diff. |
| [code-review](./skills/code-review/) | Review the code in the current change. Uses a language server when one is available, and does not build or run the project. |
| [writing-review](./skills/writing-review/) | Review docs and other writing. Applies technical-writing. |
| [technical-writing](./skills/technical-writing/) | Writing standard for docs, RFCs, READMEs, pull requests, and commit messages. Copied from pstack (Lauren Tan, MIT). |
| [understand-the-problem](./skills/understand-the-problem/) | Answer what the problem is, including parts you discover, who it affects and why they would care, and whether it is a symptom of a different problem. Look up a goal, a Jira issue, or work in the current project before answering. |
| [unslop](./skills/unslop/) | Remove AI tells from writing. Copied from pstack (Lauren Tan, MIT). `technical-writing` applies this skill. |
| [wat](./skills/wat/) | Explain something technical to someone who is not savvy in that topic, in plain language. |
| [github-actions-hardening](./skills/github-actions-hardening/) | Audit and harden GitHub Actions workflows: action pinning, token permissions, risky triggers, script injection, and OIDC. |
| [gh-cli-ci-ops](./skills/gh-cli-ci-ops/) | Use the gh CLI for pull requests, workflow runs, rulesets, and releases. |
| [github-rulesets-required-checks](./skills/github-rulesets-required-checks/) | Read, change, and debug rulesets and required status checks, including checks stuck on "Expected". |
| [dev-tooling-mise](./skills/dev-tooling-mise/) | Set up a repo's tools and tasks with mise so a fresh checkout runs and agents can run every task safely. |
| [ui-review-checklist](./skills/ui-review-checklist/) | Review a user-facing change with evidence from the real UI: states, accessibility, and copy. |
| [qa-verification](./skills/qa-verification/) | Prove a change works the way a user sees it: behavior tests, minimal repros, test reviews, and deployed checks. |
| [security-review](./skills/security-review/) | Review a change for security risk, credential changes, and leaked secrets. |

## Install

Grok, Codex, and Antigravity all read personal skills from `~/.agents/skills/`. Install with the [Skills CLI](https://skills.sh/):

```bash
npx skills add Zooce/skills
npx skills add Zooce/skills@code-review
```

Or link each skill directory from a local checkout into `~/.agents/skills/` so all three hosts share one copy:

```bash
for skill in skills/*/; do
  ln -sfn "$PWD/${skill%/}" "$HOME/.agents/skills/$(basename "$skill")"
done
```

In Grok Build, open Customize, choose From GitHub Repository, import `Zooce/skills`, then install `zooce` at User scope. The marketplace index is `.cursor-plugin/marketplace.json`.

## Verify

Install [mise](https://mise.jdx.dev/), then run:

```bash
mise trust
mise install
mise run verify
```

`mise run verify` checks the plugin manifests against the vendored schemas from [cursor/plugins](https://github.com/cursor/plugins), then runs the validator and hook tests.

## Stop hook

The plugin ships hooks in [`hooks/hooks.json`](./hooks/hooks.json). `beforeSubmitPrompt` records `HEAD` for each git repo when a turn starts. Cloud agents do not run `sessionStart`; they do run `beforeSubmitPrompt`. The record is stored outside the repo, in the system temp directory, or in `ZOOCE_STOP_VERIFY_STATE_DIR` when that variable is set.

On `stop`, [`hooks/verify-stop.mjs`](./hooks/verify-stop.mjs) runs the repo verification command when the working tree is dirty, when the turn created a commit, or when `HEAD` moved after the last completed stop and that commit has not been checked. A failed command returns `followup_message` so the agent keeps working. The stop hook writes `{}` when `status` is `aborted` or `error`, when the clean `HEAD` has nothing new to check, when that `HEAD` was already verified, when the branch tip is already in the base branch, when no verification command exists, or when `loop_count` is already 2.

Command selection, in order:

1. `.cursor/stop-verify.json` with a `command` string
2. `mise run verify` when `mise.toml` or `.mise.toml` defines a `verify` task
3. `npm run verify` when `package.json` defines `scripts.verify`

Plugin `stop` hooks run from the workspace root, so the plugin command uses `${CURSOR_PLUGIN_ROOT}`. Cloud agents load project hooks from `.cursor/hooks.json`. This repo commits [`.cursor/hooks.json`](./.cursor/hooks.json) and sets the verification command in [`.cursor/stop-verify.json`](./.cursor/stop-verify.json).

Grok Build sessions with the plugin installed already run the plugin hook. For cloud agents in another repo, commit the script and this `.cursor/hooks.json`:

```json
{
  "version": 1,
  "hooks": {
    "beforeSubmitPrompt": [
      {
        "command": "node hooks/verify-stop.mjs",
        "timeout": 10
      }
    ],
    "stop": [
      {
        "command": "node hooks/verify-stop.mjs",
        "timeout": 180,
        "loop_limit": 2
      }
    ]
  }
}
```

Copy `hooks/verify-stop.mjs` into that repo. Set `.cursor/stop-verify.json` when auto-detection would pick the wrong command.

## Layout

```
AGENTS.md
.cursor-plugin/
  plugin.json
  marketplace.json
.cursor/
  hooks.json
hooks/
  hooks.json
  verify-stop.mjs
agents/
  code-reviewer.md
rules/
  ai-use.mdc
  fix-gaps-before-done.mdc
  review-before-pr.mdc
skills/
  skill-name/
    SKILL.md
    scripts/       # optional
    references/    # optional
```

## License

[MIT](./LICENSE)

`unslop` and `technical-writing` are unchanged copies from [pstack](https://github.com/backnotprop/pstack) by Lauren Tan (poteto), taken at commit `37d989cabf310ea2d7631f1d006117ca4cc8a799`. Upstream is [cursor/plugins/pstack](https://github.com/cursor/plugins/tree/main/pstack). Copyright (c) 2026 Lauren Tan. Each skill directory has its own `LICENSE` and `ATTRIBUTION.md`, so the notice stays with the skill when it is copied on its own.
