---
name: design
description: Design or implement a user-facing interaction with visual and usability checks.
license: Apache-2.0
metadata:
  author: ArnavBallinCode
---

# Design

Adapted by arnstack from Kiro Crew for scoped assignments.

Trace the user goal through the existing screens, design system, repository rules (`AGENTS.md`, `CLAUDE.md`, `.claude/rules/`) and any local design skills (`.agents/skills/`, `.claude/skills/`). Find the closest existing screen and inspect how it implements the same interaction. Reuse its components, variants, tokens, layout and interaction conventions where they fit. Explain any new pattern and why an existing one cannot meet the requirement. For an unresolved product choice, show a focused option before a costly implementation. Include loading, empty, error, retry and success states.

Check responsive layouts, keyboard order, focus visibility and accessible names. Examine the rendered result with authorized host tools. Compare the result with the reference screen in matching states and viewports. Recheck other screens using changed shared styles or components. Give the reviewer reproduction steps without prescribing a verdict.

- **Discoverability**: can a first-time user find this feature without
  being told where it is?
- **Plain language**: do labels, empty states, and messages make sense
  without developer jargon?
- **Zero-context comprehension**: does the screen explain itself to
  someone who never read the PR, the docs, or this conversation?

Report the tested viewports, evidence and missing checks. Never claim visual verification from source inspection alone.
