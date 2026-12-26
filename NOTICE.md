# Attribution

ArnavBallinCode maintains arnstack. Skill metadata credits the arnstack edition. The upstream authors retain their copyrights.

| Source | Included skills | License notice |
| --- | --- | --- |
| [Theo Browne's tstack](https://github.com/t3dotgg/tstack/tree/b4260d887cf22bd26617cdf86847138577d46414/skills) | takeover, leaving-pr-comments, file-pr, full-send, full-stop, babysit-pr, modernise (upstream modernize) | [MIT](licenses/tstack.txt) |
| [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/b7b93c36be9bcc36a74db438e0fd385d660bc559/pstack/skills/in-your-own-words) | in-your-own-words | [MIT](licenses/pstack.txt) |
| [Matt Pocock's skills](https://github.com/mattpocock/skills), copied from the Voxbento checkout | handoff | [MIT](licenses/handoff.txt) |
| [shadcn/improve](https://github.com/shadcn/improve), copied from the Voxbento checkout | improve | [MIT](licenses/improve.txt) |

## Coding agent prompts

These Arnstack workflows were inspired by [Theo Browne’s X thread](https://x.com/theo/status/2136193752117252340) from December 24, 2026, [compiled by Jacob Hands](https://theo-prompts-3yjpl7.jartifacts.dev/). The links below point to the individual prompts. Arnstack supplies its own instructions for evidence, privacy and authorization.

- Agent workflows — [agent-history](https://x.com/theo/status/2136193754206015597), [compute-audit](https://x.com/theo/status/2136193755938222190), [tool-latency](https://x.com/theo/status/2136193757372686745), [agent-evals](https://x.com/theo/status/2136193760891724100)
- Performance and cost — [runtime-performance](https://x.com/theo/status/2136193758953976207), [app-costs](https://x.com/theo/status/2136193763924226372), [ci-performance](https://x.com/theo/status/2136193768747589704)
- Repository maintenance — [slop-audit](https://x.com/theo/status/2136193762397438207), [triage-backlog](https://x.com/theo/status/2136193765660610755), [test-audit](https://x.com/theo/status/2136193767246094538)

## Kiro Crew

The orchestrator skill adapts [goal-conductor](https://github.com/kirodotdev/KiroCrew/tree/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/builtin_skills/goal-conductor) and [team-lead](https://github.com/kirodotdev/KiroCrew/tree/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/builtin_skills/team-lead) from v0.15.0. Copyright Amazon.com, Inc. or its affiliates. See the [Apache 2.0 license](licenses/kirocrew.txt) and [original notice](licenses/kirocrew-NOTICE.txt). The original notice describes the full upstream distribution. Arnstack includes only selected instructions and Python helpers.

Arnstack adapted the coordination procedure for host-managed tasks, extracted the team lead selection rules and removed edition checks and the platform integration from accept_eval.py. The ledger_entry.py helper is unchanged. The [assignment guide](skills/orchestrator/references/assignment.md) adapts Crew’s work-items, round-0 and verify-done guidance for host-managed sessions, including the issue triage example in the README.

The learn skill includes a shortened correction checklist from [self-rca](https://github.com/kirodotdev/KiroCrew/blob/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/skills/self-rca/SKILL.md) under the same Apache 2.0 license. Arnstack added private storage guidance.

Arnstack adapted the [auto-improvement engineer](https://github.com/kirodotdev/KiroCrew/blob/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/apps/builtins/auto_improvement/agents/engineer.json), frontend-design-workflow and rubber-duck at that Crew revision into build, design and review. The adaptations omit Crew runtime calls and add host-independent scope and evidence rules.

## Superpowers

Debug, test and verify use shortened procedures and checklists from [Superpowers](https://github.com/obra/superpowers/tree/522986dabe61efd8bee711a6ffe30df679cf6195/skills) under the [MIT license](licenses/superpowers.txt). Copyright (c) 2025 Jesse Vincent. See the [source manifest](test/upstream.json) for each original path and digest. Per-file repository and revision fields override the defaults.

## Orca

Copyright (c) 2026 Lovecast Inc. [MIT license](licenses/orca.txt). Arnstack adapts [Orca's orchestration guides](https://github.com/stablyai/orca/tree/4b2e5712f4ddd2a41e2b324a801a224a5962fe03/src/cli/skills/guides/orchestration), parallel launch, placement, recovery and worker teardown guidance, decision gate and dispatch behavior, and bot evaluation checks. The adaptations use a private goal record, host-managed launches, compact output and independent acceptance. Orca's desktop runtime is optional.

## gstack

Copyright (c) 2026 Garry Tan. [MIT license](licenses/gstack.txt). The [review checklist](skills/review/references/checklist.md) adapts the [upstream checks](https://github.com/garrytan/gstack/blob/aca69b8f54cc81613ada0328e1886aaa49623fdd/review/checklist.md) for read-only review without automatic fixes or specialist launches.

## T3 Code

Arnstack integrates with [T3 Code](https://github.com/pingdotgg/t3code) host capabilities when running inside T3 Code—including worktrees, `t3.json` discovery, `delegate_task`, PR watches (`watch_pull_request`), CI logs, Antigravity Gemini review (`agy-loop`), and preview/device tools—without bundling T3 Code source files. See the [T3 integration guide](skills/orchestrator/references/t3.md).

## Memory design references

The cross-project memory (`skills/orchestrator/scripts/memory*.mjs`) is original Arnstack code. No third-party source files are copied. Its design follows published behavior from these projects:

- [claude-mem](https://github.com/thedotmack/claude-mem) (Apache-2.0): per-agent hook adapters that normalize payloads, a capped context index at session start with search for details, `<private>` tag stripping, and skipping context injection on resume.
- [Supermemory's Claude Code plugin](https://github.com/supermemoryai/claude-supermemory) (MIT): prompt-time recall deduplicated per session, plus redaction of tokens, bearer strings, private keys and credentials in URLs.
- [T3 Code](https://github.com/pingdotgg/t3code) (MIT): token-budgeted context handoff that keeps the original request and recent turns first.
- [Letta](https://github.com/letta-ai/letta) (Apache-2.0) memory blocks and [mem0](https://github.com/mem0ai/mem0) (Apache-2.0): character-limited memory sections and duplicate merging before adding a memory.
- Hook formats follow the public documentation for Claude Code, OpenAI Codex, Gemini CLI and Kiro.

## Portfolio

The docs theme and deployment workflow adapt [Arnav Angarkar’s portfolio](https://github.com/ArnavBallinCode/ArnavBallinCode.github.io/tree/7e6fedd1976cd6dd81a7c0e7eba8e7538186651e) under its [MIT license](licenses/portfolio.txt). The site serves Inter and JetBrains Mono locally with their SIL Open Font License files.
