# zooce/skills

Run `mise run verify` and a read-only diff review (`code-reviewer` in Grok Build, or a read-only review subagent or host diff review in Grok, Codex, and Antigravity) before opening or updating a pull request.

Cloud agents may merge a pull request to `main` once `mise run verify` passes, `code-reviewer` reports `Verdict: APPROVE` and `Risk: LOW`, and every GitHub CI check passes.

A `HIGH`-risk pull request waits for zooce to review and merge.

This is a public repository. Do not include personal information, emails, local paths, internal IDs, or references to private repositories.
