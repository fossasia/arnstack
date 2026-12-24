# Approach: orchestration, cost and proposed changes

## 1. Purpose

This file records how arnstack orchestrates a BRD-to-production goal today, how that compares with Kiro Crew, and three proposed improvements. Statements about current behaviour cite the file they were checked in. Statements about Kiro Crew's runtime come from the project owner and were not checked against Kiro's source in this pass.

## 2. Roles today (arnstack and Kiro Crew)

Arnstack has three roles, ported from Kiro Crew ([docs/agents-and-skills.md](docs/agents-and-skills.md) §2 and §3, table at "Arnstack agents").

| Arnstack role | Kiro Crew source | What it does |
|---|---|---|
| `orchestrator` | `kirocrew-conductor` | Plans, assigns and verifies. Cannot edit code. |
| `team-lead` | `kirocrew-team-lead` | Owns one line of work. Does small items itself and dispatches the rest. |
| `sub-agent` | `kirocrew-worker` | Owns one item in one mode: build, debug, design, review or test. |

- **Modes, not agents.** There are no fixed reviewer, tester or knowledge agents ([docs/agents-and-skills.md](docs/agents-and-skills.md) §2 and the "Dropped from the previous draft" line in §3). Review and test are work items given to a session that did not write the change.
- **No standing domain leads.** The skill says to use a team lead per subsystem "only when it owns several related tasks" ([skills/orchestrator/SKILL.md](skills/orchestrator/SKILL.md) line 22). No permanent frontend, AI or testing lead exists anywhere in the role list.
- **Independent checks.** Every managed goal ends with independent review and test. Multi-item plans also get an independent plan review ([docs/agents-and-skills.md](docs/agents-and-skills.md) §2, last paragraph).
- **Nesting** is capped at depth 2 ([docs/agents-and-skills.md](docs/agents-and-skills.md) §2, "Routing rule").

The runtime differs. Per the project owner, Kiro supplies a live work ledger that wakes the conductor when a worker reports, the `accept_eval` tool, a 5-minute patrol that flags stale workers, and a Workers panel. Arnstack relies on the host (Codex, Claude Code, T3 Code, Antigravity) for sessions. It keeps its own ledger through the CLI (`arnstack flow ...`, [docs/guide.md](docs/guide.md) line 550 for `reserve`). Its acceptance helper is `skills/orchestrator/scripts/accept_eval.py` ([docs/agents-and-skills.md](docs/agents-and-skills.md) §4B).

## 3. Choosing the lightest path

[skills/orchestrator/SKILL.md](skills/orchestrator/SKILL.md) line 20 ("Choose the lightest authorized path") and [skills/orchestrator/references/team-lead.md](skills/orchestrator/references/team-lead.md) set the order:

1. A direct session for a routine task.
2. An orchestrator with one sub-agent per independent line of work.
3. A team lead only when a line has several parallel parts, or many small items the lead can do itself. The team-lead test is "one acceptance condition, met before this turn ends, with nothing outside this session to wait on: do it yourself. Everything else is dispatched."

A lead with a single child is overhead. It adds its own context load, brief, patrol and relay of one worker's output, and gives nothing the orchestrator could not do directly. This sentence is the project's judgement. No repo file states it.

**Worked example.** The owner's Kiro run of the SuperApp referral build used 12 sessions: four lane leads with one dev worker each, a review, an integration lead with its combine worker, and one more. The lighter shape is about 7 sessions:

| Session | Count |
|---|---|
| Lane workers (same four branches) | 4 |
| Independent review | 1 |
| Integration worker | 1 |
| Independent test | 1 |
| **Total** | **7** |

Branches and author/checker separation stay the same. The counts were read from a screenshot of the Workers panel, not from that run's ledger, so treat them as approximate.

## 4. Token cost today

What already saves tokens:

- **Lightest path** (section 3).
- **Small briefs.** Sub-agents get scoped briefs, file locations and acceptance criteria, and return concise status and evidence. Detailed logs are fetched only for failed or disputed checks ([docs/implementation-plan.md](docs/implementation-plan.md) line 80). The parent keeps logs out of its context unless a check fails ([skills/orchestrator/references/run.md](skills/orchestrator/references/run.md) line 23).
- **One mode per item.** Each sub-agent loads one skill ([docs/agents-and-skills.md](docs/agents-and-skills.md) §3).
- **Effort sets concurrency.** Economy 1, Balanced 2, Thorough 4 ([docs/guide.md](docs/guide.md) lines 296 and 414).
- **A token budget.** `--budget <tokens>` pauses new starts at the reported total ([docs/guide.md](docs/guide.md) lines 444 and 520). It counts only usage the parent reports.

The fixed cost worth keeping: one implementation item becomes three sessions (build, review, test). A plan with two or more implementation items adds a plan review ([docs/guide.md](docs/guide.md) line 299). This is what keeps the author separate from the checker.

## 5. Gaps

**No model picker.**

| Source | What it says |
|---|---|
| [docs/guide.md](docs/guide.md) line 287 | "There is no numeric complexity score, automatic model picker or fixed number of agents per issue." |
| [docs/guide.md](docs/guide.md) line 417 | Effort "does not select a model or change its reasoning settings." |
| [skills/orchestrator/references/dispatch.md](skills/orchestrator/references/dispatch.md) line 9 | `--model` on `flow reserve` is a label, "never switches for selecting a live host." |
| [docs/implementation-plan.md](docs/implementation-plan.md) line 25 | "Never turn on a setting, install a service or substitute a model to make a workflow pass." |
| [skills/agy-loop/SKILL.md](skills/agy-loop/SKILL.md) line 14 | The only place that picks a model: in T3 Code, a Gemini model the Antigravity instance advertises. A named model is honoured. |
| [skills/improve/SKILL.md](skills/improve/SKILL.md) line 15 | States the economics (expensive model plans, cheaper models execute) with no mechanism. |

**No production loop.** A search of `skills/` and `docs/` found no incident, alerting or monitoring handling. The only "monitoring" is PR and CI watching ([skills/babysit-pr/SKILL.md](skills/babysit-pr/SKILL.md), [docs/guide.md](docs/guide.md) line 332). The flow ends at the PR (`babysit-pr`, `full-stop`, `full-send`). A production bug returns only when someone files an issue and runs `$debug`.

**Security-conductor was deliberately not ported** ([docs/agents-and-skills.md](docs/agents-and-skills.md) §3 "Not ported" and §4E "Skipped on purpose").

## 6. Proposal A: model-tier picker

1. **Discover models at run start.** Ask the host (T3 Code advertises them, as `agy-loop` shows). Elsewhere read host config, or ask the user once. Store the result in the project's private settings.
2. **Role to tier table.**

   | Role or task | Tier |
   |---|---|
   | Orchestrator, plan, plan review | Strongest |
   | Build, debug | Strong. Mid for small, well-specified items. |
   | Review | Strong, preferably a different model family from the author (`agy-loop` already does this) |
   | Test, triage, babysit-pr and CI watching | Cheap or mid |
   | Team lead | Same as build |

3. **Escalate on failure, never downgrade.** After two failed checks on a mid tier, retry on the stronger tier instead of a third attempt on the same model.
4. **Guardrails.**
   - A user-named model always wins.
   - Off unless the project opts in.
   - Never silently substitute an unapproved model. Report when the chosen one is unavailable.
   - Record the model actually used on `arnstack flow reserve` (`--model` already exists as a label), so usage limits show cost per tier.
5. **Measure.** Add a "tiered vs single model" case to the comparison set in [docs/implementation-plan.md](docs/implementation-plan.md) (line 136). That list already holds provider, model and settings constant within a comparison, so the new case needs its own rule.

**Status.** Shipped as advisory hints. The default is to inherit the parent model, as Claude Code and Codex subagents do. A per-role map (`arnstack roles set <role> --tier --model --reasoning`) pairs a model with a reasoning effort, as Orca, pstack and Codex do. The built-in rule that reviews use the strongest tier follows Superpowers' guidance to reserve the most capable model for whole-branch review. The role table above is a proposal. The code no longer sends tests to the cheap tier by default, because Superpowers and Aider both keep cheap models away from multi-step work and verification. The two-failure escalation is an unbenchmarked heuristic until `benchmark.mjs` shows otherwise.

**Limitation.** A session can switch models only where the host allows it (T3 Code, Claude Code sub-agents). Elsewhere the picker can only recommend and record.

## 7. Proposal B: production entry point

A new skill that turns a production alert or error log into an issue and routes it through `$debug`. It makes the explainer's production-incident loop real. It must keep the existing rules: no production changes without the user's grant ([skills/full-send/SKILL.md](skills/full-send/SKILL.md) line 121) and human-only merge.

## 8. Proposal C: security review mode

**Status.** Available through [`review`](../../skills/review/SKILL.md). The reviewer applies the [first-pass security checks](../../skills/review/references/checklist.md) in depth when a change affects payments, rewards or sign-in, or when the user requests a security review. Trace actual behaviour through shared code. A mention in a filename or comment alone leaves the ordinary review in place.

The same read-only reviewer follows untrusted input, including model and tool output, through permissions, tenant boundaries, consent and validation before writes. For example, can a retry grant a reward twice? Report the evidence and any gaps alongside the usual findings. This requires no extra agent, stage or CLI flag. See [How review works](../guide.md#how-review-works).

## 9. Explainer animation fixes

Target: [explainer/brd-to-production.html](explainer/brd-to-production.html). Observed there:

| Observed | Where |
|---|---|
| Five standing team leads: AI workflow, Backend, Frontend, Testing, Infra / DevOps | `LEAD` array, line 251. "The job is split into areas" text, line 162. |
| Testing shown as a team that receives sorted problems | "Testing and sorting problems" text, line 166 |
| Production incidents feed back to a lead automatically | "Live, and still watching" text, line 168, and the incident code at line 402 |
| A `$reviewer` label | Line 309 |
| Caption "Back to the team: the cycle keeps running" placed at x 734, y 432 | Line 430. The overlap with the loop line was reported by the owner. It was not re-rendered in this pass. |

Changes to match arnstack:

- Show leads appearing only when a line of work needs one.
- Show review and test as independent checks in fresh sessions.
- Mark the production loop as planned (Proposal B).
- Replace `$reviewer` with "review".
- Move the scene 8 caption off the loop line.

**Status: done.** `explainer/brd-to-production.html` was rewritten on a shared engine (`explainer/engine.js`) to show only what arnstack does today. A team lead appears only when an area needs one. Review and test are fresh sessions. Security checks appear within review. The production loop, deploy and cheaper models are drawn as planned. `issue-triage.html` uses the same engine, and the old `optimal-brd-to-production.html` redirects to the new page. The README shows both as GIFs recorded by `site/record.mjs`.

## 10. Next steps

1. Open issues for Proposals A and B.
2. Fix the explainer (section 9).
3. Build the model picker behind an opt-in setting.
4. Measure it with the case added in section 6, step 5.
