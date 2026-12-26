# Arnstack architecture and skill sources

[Implementation plan](implementation-plan.md) · [Current project commands](project-commands.md)

## 1. System overview

A single session can load any installed skill. For authorized multi-agent work, the lead can implement small tasks or coordinate independent sub-agents. Orchestrator mode reserves the parent for coordination and acceptance. The host supplies the sessions and enforces permissions. The role names describe instructions, not installed host agent profiles.

```
                              YOU
          (CLI: run / status / resume   |   chat: "$orchestrator BRD.md")
                               |
 ============================ ARNSTACK ==================================
 |                                                                      |
 |  INSTALL LAYER (Skills CLI)           LEARNING LAYER                 |
 |   global ~/.agents/skills              ~/.arnstack/ (private)        |
 |   project <repo>/.agents/skills          preferences, lessons        |
 |   init: new or existing project          projects/<id>/ facts        |
 |   providers: Codex, Claude, AGY          candidates/pending          |
 |                                        approval needed to go global  |
 |                                        or team-shared                |
 |                                                                      |
 |  ORCHESTRATION LAYER                                                 |
 |                                                                      |
 |   direct ---------------------------> one session, skills loaded     |
 |   team-lead --> small items itself                                   |
 |        \-----> dispatch sub-agents                                   |
 |   orchestrator --> plan --> ledger --> sub-agents --> accept        |
 |        (never edits code)             (accept_eval.py, ledger_entry) |
 |                                                                      |
 |        sub-agents (one item each, report status + evidence)         |
 |        +-- build mode   +-- debug mode   +-- design mode             |
 |        +-- review mode (report only, never wrote the change)         |
 |        +-- test mode   (no source edits, never wrote the change)      |
 |                                                                      |
 |  SKILL LAYER                                                         |
 |   engineering: plan build debug design review test verify learn      |
 |   delivery:    file-pr babysit-pr full-send full-stop work-later     |
 |                leaving-pr-comments reconcile-epic modernise takeover |
 |   agents:      agent-history compute-audit tool-latency agent-evals  |
 |   performance: runtime-performance app-costs ci-performance          |
 |   maintenance: slop-audit triage-backlog test-audit                  |
 |   other:       handoff agy-loop improve teach teach-coursework       |
 |                in-your-own-words                                      |
 |                                                                      |
 ========================================================================
                               |  uses whatever the host offers
          +--------------------+---------------------+
        T3 Code                                  Other hosts
   worktrees + cleanup                        native sub-agents
   delegation, handoff                        git, gh
   PR watch, CI logs                          local files
   preview, devices, schedules
```

The CLI stores preferences, manifest facts, lessons and checkpoints privately. Use `arnstack memory lesson "<cause>" "<rule>"` for verified project lessons. Respect disabled learning and review previews before approval.

Adding `--scope global` or `--scope team` queues a candidate. Inspect `arnstack memory candidates` and preview `arnstack memory promote <id> --dry-run`. Only after approval use `arnstack memory promote <id> --yes`. Global preferences stay private. Team promotion edits the project's `AGENTS.md` by default. Check for later edits before `arnstack memory undo <id>`, which restores the previous target and returns the candidate to pending.

## 2. Upstream role sources

The [public Crew source](https://github.com/kirodotdev/KiroCrew/tree/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9) supplies reusable procedures. See the [import manifest](../test/upstream.json) for copied paths, hashes and modifications.

Read from `~/.kiro/agents/kirocrew-conductor.json` and `kirocrew-team-lead.json`:

- **Three roles do the work.** `kirocrew-conductor` coordinates and cannot write files (no `fs_write`). `kirocrew-team-lead` has the full toolset, does small items itself and delegates the rest. `kirocrew-worker` owns one item with the full toolset and reports through the ledger.
- **There is no reviewer or tester agent.** Review and test are work items given to a worker that did not write the change: "an author grading its own work reports the result it already believes."
- **A plan reviewer exists as a work item.** For goals with more than one item, the orchestrator dispatches one reviewer item before work starts and again at each round close, to a session that wrote none of the work. It reports only. It never decides, commits or pushes. A one-item goal gets no reviewer unless the user asks.
- **`kirocrew-knowledge` is not a learning agent.** Its whole prompt is a JSON entity-extraction instruction for Crew's Knowledge Library. Only its "extract explicit facts, do not infer" rule is reusable.
- **Routing rule.** Leaf item goes to the worker. A large item that splits goes to an orchestrator, capped at depth 2.

Arnstack changes Crew’s review schedule. Every managed goal ends with independent review and test. Every submitted plan receives independent plan review. Direct sessions can stay lightweight.

## 3. Arnstack agents

Three role definitions draw on Crew. `orchestrator` and `team-lead` are orchestrators. `sub-agent` is the role they dispatch. They are role definitions the host can run. Each one works as plain instructions where the host has no agent files.

| Arnstack agent | Ported from | Can edit code | Skills it loads |
|---|---|---|---|
| `orchestrator` | `kirocrew-conductor` + `goal-conductor` skill (instructions in [skills/orchestrator](../skills/orchestrator/SKILL.md)) | No | orchestrator, plan, handoff, reconcile-epic |
| `team-lead` | `kirocrew-team-lead` + `team-lead` skill (reference done: [team-lead.md](../skills/orchestrator/references/team-lead.md)) | Yes, small items only | orchestrator, plan, file-pr |
| `sub-agent` | `kirocrew-worker` (Crew calls it a worker) | Only build, debug or design within scope | One mode per item is selected from build, debug, review, test, design |

**Modes, not agents.** A sub-agent takes the brief for its item. A review item loads `review` and is told to report only. A test item loads `test` and does not edit source. This copies Crew's separation of author and checker without adding agent types. The orchestrator chooses a different sub-agent session for review and test than for build.

**Dropped from the previous draft:** `reviewer`, `tester` and `knowledge` as agents. Reviewer and tester are sub-agent modes (above). Knowledge becomes the `learn` skill, because Crew's version is a prompt, not a role.

**Not ported:** pipeline-conductor, security-conductor, research, heartbeat, dashboard-author, dashboard-manager, guest, lite, ledger-conductor (deprecated alias), `kirocrew` (personal assistant runtime).

## 4. Skills, grouped by origin

### A. Existing arnstack skills (keep unchanged, 16)

`agy-loop`, `babysit-pr`, `file-pr`, `full-send`, `full-stop`, `handoff`, `improve`, `in-your-own-words`, `leaving-pr-comments`, `modernise`, `plan`, `reconcile-epic`, `takeover`, `teach`, `teach-coursework`, `work-later`. These are your working habits. `full-send` requires `agy-loop`, so it stays.

### B. Ported from Kiro Crew

| Arnstack skill | Crew source | Status |
|---|---|---|
| `orchestrator` | `goal-conductor` (with `scripts/accept_eval.py`, `ledger_entry.py`, references) | Initial port. Ledger helper is unchanged from upstream. Evaluator has the Crew-only check removed. |
| `orchestrator` team-lead reference | `team-lead` | Done |
| `learn` (candidates) | `crystallize` | Global and team rule candidates supported |
| `learn` (corrections) | `self-rca`, `five-whys` | Correction checklist and project lessons supported |
| `learn` (fact extraction rule) | `kirocrew-knowledge` prompt | Manifest facts supported |
| `plan` additions | `grill`, `find-sources` | Planned, issue G |
| `review` additions | `rubber-duck` | Adapted |
| `test` | `writing-tests`, `web-verify` | Planned, issue G |
| `design` | `frontend-design-workflow` | Adapted |
| `debug` | `five-whys`, auto-improvement `scout` | Planned, issue G |
| `build` | auto-improvement `engineer` | Adapted |
| `file-pr` additions | `kirocrew-prepare-pr`, auto-improvement `pr-author` | Merge into existing, issue G |
| `babysit-pr` additions | `babysit` | Merge into existing. Keep human-merge rule. |
| `teach` additions | `explain-for` | Planned, issue G |
| Optional: `council` | `llm-council`, `best-of-n` | Optional, needs authorized model choice |

### C. Other upstreams

Debug, test and verify include selected Superpowers material. Review also uses the [read-only gstack adaptation](../skills/review/references/checklist.md). The [dispatch procedure](../skills/orchestrator/references/dispatch.md) and [trace grader](../skills/orchestrator/scripts/evaluate.mjs) adapt Orca. Its host runtime is optional. The remaining upstream candidates are listed alongside these sources.

| Arnstack skill | Source | Take only |
|---|---|---|
| `debug` | Superpowers `systematic-debugging` | Cause isolation, failing regression test first |
| `test` | Superpowers `test-driven-development`, gstack `qa` | Red-green discipline, reproduction evidence |
| `verify` | Superpowers `verification-before-completion` | Fresh evidence before claiming done |
| `review` | gstack `review` | Defect checklists (security, performance, regressions as sections, not separate skills) |
| `design` | Anthropic `frontend-design`, gstack `design-review` | Design quality checks |
| `learn` (project context) | BMAD project-context | Extract build commands and conventions with evidence |
| `learn` (skill evaluation) | Anthropic `skill-creator` | Trigger tests and paired evaluation before activating a candidate |

### D. Provided by T3 Code (use, do not copy)

Worktree creation and cleanup, setup actions, task delegation to isolated sub-agents, provider handoff, PR watching and CI logs, preview and device testing, scheduled tasks, usage tracking, per-provider skill visibility. Arnstack's `worktree` guidance reduces to "use the host's checkout; on hosts without one, use a user-authorized git worktree." Crew's `kirocrew-worktree-dev` supplies only branch-ownership and cleanup rules for that fallback.

### E. Skipped on purpose

Crew dashboard, widgets, theme, living-ui, artifacts and session-summaries. Crew deploy, remote microvm and gateway operations. Cron, goal-loop and self-nudge-loop (T3 scheduling covers it). Browser auth, recording, computer-use and image skills (host-dependent, optional later). Security-conductor and pipeline-conductor.

## 5. Final skill list

The initial catalog combined 16 existing skills with `orchestrator`, `verify`, `build`, `debug`, `test`, `review`, `design` and `learn`. The 10 standalone [audit and evaluation skills](guide.md#audits-and-evaluations) bring the total to 34. These workflows run in a direct session unless the user authorizes delegation.

Anything in B or C that fails its fixture comparison in issue G is dropped.

## 6. Agent to skill matrix

| Skill | orchestrator | team-lead | sub-agent |
|---|---|---|---|
| orchestrator | yes | yes | no |
| plan | yes | yes | no |
| verify | yes | yes | yes |
| handoff, reconcile-epic | yes | no | no |
| build | no | small items | build mode |
| debug | no | small items | debug mode |
| review | no | no | review mode |
| test | no | no | test mode |
| design | no | no | design mode |
| file-pr, babysit-pr | no | yes | no |
| learn | end of goal | end of goal | no |

Standalone skills include the [audit and evaluation skills](guide.md#audits-and-evaluations), `full-send`, `full-stop`, `work-later`, `modernise`, `takeover`, `teach`, `teach-coursework`, `improve`, `in-your-own-words`, `leaving-pr-comments` and `agy-loop`. Invoke these directly in your session.

## 7. Open points

1. At handoff, the parent can invoke `learn` when enabled. Verification alone does not approve a promotion.
2. See [NOTICE](../NOTICE.md) for included sources. Check licenses and dependencies before porting additional candidates.
3. Kiro's built-in `semantic_reviewer` sub-agent is not part of Crew. I have not checked whether it can be copied, so I have not planned on it.
