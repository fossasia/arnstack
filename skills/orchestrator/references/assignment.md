# Decide what to delegate

Adapted by Arnstack from Kiro Crew v0.15.0, goal-conductor's work-items, round-0 and verify-done references. Use the current host's tools and permissions.

## Before the first assignment

Read the request, current branch, linked issue and existing PRs once. Read only relevant project guidance, rule files (`AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, `.gemini/`, `.codex/`, `t3.json`), matching project-local skills (`.agents/skills/`, `.claude/skills/`), and build/test instructions. State the outcome, current state, proposed items, acceptance evidence, concurrency and material assumptions briefly. Keep the initial model context small. Never copy credentials or raw session logs.

A separate assignment should satisfy all three conditions.

1. **Independent.** It can run without another assignment's unfinished output. Queue dependencies for later. Keep changes that repeatedly edit the same files or depend on each other's intermediate results together.
2. **Checkable.** Describe the observable completion condition before dispatch. Identify how the parent will check the result.
3. **Worth a session.** It involves substantial work. Keep coordination, quick lookups and summaries with the parent.

In team-lead mode, apply the [small-task rule](team-lead.md). In orchestrator mode, leave code edits to authorized sub-agents. If one small item remains, recommend a direct session unless the user selected orchestration. Respect an existing managed run's required checks.

## Example adapted from Crew's issue triage

| Candidate | Owner |
|---|---|
| Triage the open issues | Parent. Check current state and related pull requests. |
| Queue the actionable ones | Parent. This is the output of triage. |
| Fix issue 42 | One implementation assignment. Group related issues intended for the same fix and PR. |
| Fix independent issue 57 | Another assignment if the work has separate ownership. |
| Check status and pick the next round | Parent. Reconcile actual handles before retrying. |
| Write the summary report | Parent. Summarize outcomes and remaining decisions. |

## Dispatch and accept

Start only ready assignments within the user's limits, available CLI slots and actual host capacity. If capacity is uncertain, start one and reassess on completion. Keep remaining items queued. Use completion signals instead of polling. Record a confirmed launch refusal with `flow failed`. Reconcile uncertain launches before retrying. Never invent a session ID.

Send each sub-agent the requirement, owned files, required evidence and remaining budget. Ask for one short report with evidence locations. Inspect detailed logs only for failures or disputes.

Wait for the report before deciding whether the item passed. Check its evidence against the original condition. A file can exist while it is still a stub. A PR's passing checks can belong to an earlier revision. Keep unrelated findings separate. Reopen work only for missed requirements. Give independent review and test assignments to fresh sessions as specified in the [run procedure](run.md).
