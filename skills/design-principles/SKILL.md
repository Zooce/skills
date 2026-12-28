---
name: design-principles
description: >
  Apply the project's durable decision principles. Use when choosing
  among designs, scoping a change, resolving a trade-off, or when the
  user runs /design-principles or /zooce:design-principles. If the
  principles are still thin, draft them with the user instead of
  deciding alone.
---

# Design principles

`principles` holds fixed engineering rules. This skill applies the project's own durable decision principles.

Read the project's durable principles before deciding. They record decisions that should stay true across changes, not a preference for this task.

If the project has no principles yet, or a decision depends on one that is not written down, propose the principle, say which past decision it comes from, and wait for the user to accept or change it. Do not invent a principle and treat it as settled.

When the principles cover the decision:

1. Name the decision.
2. Quote the principles that apply.
3. Choose the option those principles support.
4. If two principles conflict, say so and ask. Do not silently rank them.

When a decision reveals a principle that will matter again, propose adding it. Add it only after the user agrees, until the set has been evaluated.

To evaluate the set, take a past decision whose outcome is known, apply the principles without looking at that outcome, and record whether they pick the same choice. A principle that cannot be applied to a real decision is not durable yet.
