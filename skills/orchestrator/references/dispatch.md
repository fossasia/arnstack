# Supervise a managed assignment

Adapted from Orca's orchestration guide and coordinator loop. Follow host placement and wake-up rules. Only the root parent writes goal state. Repeat the goal selector on every command.

## Launch

1. Check `arnstack status --compact`. Reconcile launches and reports before assigning work. For uncertain liveness, failed starts, cancellation, teardown or missing acknowledgments, follow [recovery](recovery.md) before retrying. Silence never proves exit. For `lead`, see [lead dispatch](lead-dispatch.md).
2. Choose ready IDs within authorization, budget and capacity. Economy, Balanced and Thorough default to 1, 2 and 4 slots. One item per worker. Parallelize only independent edits with separate owners. When full, wait for host events. Never poll.
3. Read `arnstack flow brief ID --compact`. List multiple ready IDs together. Merge `shared` into each `assignments` entry by `item.id`. Load only the matching skill.
4. Reserve each slot just before launch with `arnstack flow reserve ID --receipt`. Verify `id` and `status` (launching). Keep `attempt` and `request`. Record known placement with `--provider`, `--model`, `--workspace`, `--tier strongest|standard|fast|inherit` and `--reasoning low|medium|high`. Labels are advisory. They never change the live model. Routing priority is recorded placement, escalation after two failures, project roles, then strongest for reviews or inherit otherwise.
5. Send each worker fields from its own brief. Select by key in code when possible. Copy `design`, `item`, `dependencies`, `remaining` (budget), `projectRules` and `projectSkills` when present. For every gate (plan review, review, test) also copy `source`, `requirements`, `scope` and any `phases`. Supply authorized source text for inaccessible paths. Omit `tierPlacement`, `reasoningPlacement`, `request` and `handle` from the worker’s copy of `item`. Exclude `memory`, `routing`, `shared`, `assignments`, private state, chats, logs and secrets.
6. Include the goal, receipt attempt and request ID, revision, workspace, allowed changes, constraints, relevant decisions and required evidence. Tell checkers to use `row.condition ?? requirements[row.requirement]`, check scope evidence and remaining dependencies, and treat `null` as no proof here. Never substitute memory. Request changed paths, concise proof and blockers.
7. Launch once. Deduplicate by request ID when supported. Bind the actual handle with `arnstack flow attach ID ATTEMPT HANDLE`. Use `flow start ID HANDLE` only for existing unreserved sessions. Follow host continuation rules.

## Results and decisions

- Process each result once. Record `flow report ID ATTEMPT "evidence location"`, verify independently, then `flow accept ID ATTEMPT "proof and revision"` or `flow reject ID ATTEMPT "reason"`. A failing test may prove a diagnosis, never a required pass. Recompute readiness. Stop after three rejections. Reopening rejected work needs user approval.
- Count known usage increments once with `--tokens N`, including failures. Never estimate. Stop optional calls at the budget and get approval for increases. Delayed usage makes limits advisory. For safe result retries see [request IDs](recovery.md).
- For stale checks inspect changed paths. Restore only disposable output when safe. Otherwise settle, reject as stale and recheck. Three consecutive stale rejections halt the check separately from defects. A stale reservation cannot attach. Confirm termination before cancellation.
- Use a stable key for `flow ask ID KEY "question"` and `flow answer ID KEY "answer"`. Relay answers to waiting sessions. Answers are immutable, safe to replay and grant no permissions. Live sessions keep their slots. For settled external waits, use `flow block ID ATTEMPT "reason"` and reopen when resolved. Queued work needs all answers and prerequisites.
