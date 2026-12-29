# Supervise a managed assignment

Adapted from Orca's orchestration guide and coordinator loop. Follow host placement and wake-up rules. Only the root parent writes goal state. Repeat the goal selector on every command.

## Launch

1. Read `arnstack status --compact`. Reconcile launches and reports first. For uncertain liveness, failed starts, cancellation, teardown or lost write acknowledgments, follow [recovery](recovery.md) before retrying. Never infer exit from silence. For a plan with `lead`, follow [lead dispatch](lead-dispatch.md).
2. Select ready IDs within authorization, budget and host capacity. Economy, Balanced and Thorough default to one, two and four slots. Give each worker one item. Parallelize only independent edits with separate ownership. If full, wait for a host event. Never poll.
3. Read `arnstack flow brief ID --compact` per assignment. In a check brief, use each `scope` row’s evidence. `null` means no proof supplied here. Never substitute memory. A missing condition equals `requirements[row.requirement]`. Also check remaining `dependencies`. Load only the matching skill.
4. Immediately before launch run `arnstack flow reserve ID`. It consumes a slot. Read the matching `ID #ATTEMPT launching REQUEST` in the one-line reply. Use `--compact` for structured output when needed. Record actual placement when known with `--provider`, `--model`, `--workspace`, `--tier strongest|standard|fast|inherit` and `--reasoning low|medium|high`. These labels do not switch the live host. Routing is advisory. Recorded placement takes priority, then escalation after two failures, project roles, then strongest for reviews or inherit for other work.
5. Send the goal, item, attempt, request ID, target revision, workspace, allowed changes, constraints, relevant decisions, remaining budget, projectRules, projectSkills and acceptance evidence required. Ask for changed paths, concise proof and blockers. Omit private state, full chats, logs and secrets.
6. Launch once. Use host deduplication by request ID if supported. Bind the real handle with `arnstack flow attach ID ATTEMPT HANDLE`. Use `flow start ID HANDLE` only for an existing session without a reservation. Follow the host's continuation instructions.

## Results and decisions

- On wake, process each result once. Record `flow report ID ATTEMPT "evidence location"`, verify independently, then `flow accept ID ATTEMPT "proof and revision"` or `flow reject ID ATTEMPT "reason"`. A failing test can prove an investigation but cannot satisfy a passing requirement. Recompute readiness. Stop after three rejections. Reopening rejected work needs user approval.
- Count each known usage increment once with `--tokens N`, including failures. Never guess usage. Stop optional calls at the budget and get approval for increases. Delayed usage makes limits advisory. For safe write retries see [receipts](recovery.md).
- For stale checks inspect changed paths. Restore only disposable output when safe. Otherwise settle, reject the stale result and recheck. Three consecutive stale rejections halt the check separately from defects. A reservation cannot attach to changed files. Confirm termination before cancellation.
- Use `flow ask ID KEY "question"` and `flow answer ID KEY "answer"` with a stable key. Relay answers to waiting sessions. Answers are immutable, safe to replay and grant no permissions. Live sessions keep their slots. For a settled external wait, use `flow block ID ATTEMPT "reason"` and reopen when resolved. Queued work needs all answers and prerequisites.
