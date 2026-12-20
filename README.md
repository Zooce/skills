# zooce

Plugin for Grok, Grok Build, and Claude Code. Each skill is a `SKILL.md`. The `code-reviewer` agent reviews a branch before it becomes a pull request. The marketplace has the same name.

## Agents

| Agent | Description |
| ----- | ----------- |
| [code-reviewer](./agents/code-reviewer.md) | Read-only review of the current branch against the target branch and the task. Runs before a pull request, for every target branch. Reports Act On findings, a verdict, and a risk. |

## Rules

| Rule | Description |
| ---- | ----------- |
| [review-before-pr](./rules/review-before-pr.mdc) | Launch `code-reviewer` before pushing a change that will become a pull request, for every target branch. |

## Skills

| Skill | Description |
| ----- | ----------- |
| [principles](./skills/principles/) | Make a small safe slice, prove the work, design from the data with no code comments, and keep writing short without dropping meaning. |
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
| [github-actions-hardening](./skills/github-actions-hardening/) | Audit and harden GitHub Actions workflows: action pinning, token permissions, risky triggers, script injection, and OIDC. |
| [gh-cli-ci-ops](./skills/gh-cli-ci-ops/) | Use the gh CLI for pull requests, workflow runs, rulesets, and releases. |
| [github-rulesets-required-checks](./skills/github-rulesets-required-checks/) | Read, change, and debug rulesets and required status checks, including checks stuck on "Expected". |
| [dev-tooling-mise](./skills/dev-tooling-mise/) | Set up a repo's tools and tasks with mise so a fresh checkout runs and agents can run every task safely. |
| [ui-review-checklist](./skills/ui-review-checklist/) | Review a user-facing change with evidence from the real UI: states, accessibility, and copy. |
| [qa-verification](./skills/qa-verification/) | Prove a change works the way a user sees it: behavior tests, minimal repros, test reviews, and deployed checks. |
| [security-review](./skills/security-review/) | Review a change for security risk, credential changes, and leaked secrets. |

## Install

With the [Skills CLI](https://skills.sh/):

```bash
npx skills add Zooce/skills
npx skills add Zooce/skills@code-review
```

The plugin:

```bash
# Grok
grok plugin marketplace add Zooce/skills
grok plugin install zooce --trust

# Claude Code
claude plugin marketplace add Zooce/skills
claude plugin install zooce@zooce
```

In Grok Build, open Customize, choose From GitHub Repository, import `Zooce/skills`, then install `zooce` at User scope.

## Verify

Install [mise](https://mise.jdx.dev/), then run:

```bash
mise trust
mise install
mise run verify
```

`mise run verify` checks the plugin manifests against the vendored schemas from [cursor/plugins](https://github.com/cursor/plugins), then runs the validator tests.

## Layout

```
.claude-plugin/
  plugin.json
  marketplace.json
.cursor-plugin/
  plugin.json
  marketplace.json
agents/
  code-reviewer.md
rules/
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
