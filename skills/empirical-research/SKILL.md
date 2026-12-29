---
name: empirical-research
description: >
  Research a new ask or idea against the project's principles and goals,
  and check the conclusion with evidence. Use when a new request, idea,
  or design needs a decision, or when the user runs
  /empirical-research or /zooce:empirical-research.
---

# Empirical research

Take the ask as a claim to test, not as a plan to execute.

1. Restate the ask and the decision it requires.
2. Read the design principles and the project goals. Name the ones that bear on this ask.
3. List the options, including doing nothing.
4. Check each option against evidence you can get now: the code, a test, a measurement, a document, or a small experiment. Prefer a spec, the source code, the official docs, or a measured run over a summary. Do not treat a plausible argument as a check.
5. Say which option the principles and goals support, what the evidence showed, and what remains unknown.
6. If the evidence contradicts a principle or a goal, report the contradiction. Do not rewrite the principle to fit the result.

When an option looks right, build the smallest prototype that could disprove it before you accept it.

Write every correction the user makes, and every lesson from the research, back into the project's principles and goals files after the user agrees.

Early on, bring the conclusion back before acting on it. Evaluate the set as `design-principles` describes. Once the principles and goals have been evaluated and cover this kind of decision, the conclusion can guide the work, and the evidence stays with it.
