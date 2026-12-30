# zooce/skills

Run `mise run verify` and a read-only diff review (`code-reviewer` in Grok Build, or a read-only review subagent or host diff review in Grok, Codex, and Antigravity) before opening or updating a pull request. Use at most two review rounds for each change pushed for a pull request. If the first review reports `APPROVE`, proceed as normal. If the first review has Act On findings, fix every one and review a second time. If Act On findings remain after the second round, stop reviewing, push, open or update the pull request, list the remaining findings in the pull request body, and do not self-merge. zooce decides.

Cloud agents may merge a pull request to `main` once `mise run verify` passes, `code-reviewer` reports `Verdict: APPROVE` and `Risk: LOW` within those two rounds, and every GitHub CI check passes.

A `HIGH`-risk pull request waits for zooce to review and merge.

This is a public repository. Do not include personal information, emails, local paths, internal IDs, or references to private repositories.
