# Supervise a managed assignment

Adapted from Orca's orchestration guide, coordinator loop, recovery and worker teardown. Use the installed host's placement and wake-up rules. Only the root parent writes goal state. Repeat the goal selector on every command.

## Start and return

1. Read `arnstack status --compact`. Process unresolved launches and reports first. Work from ready IDs, actual host capacity and user authorization. If no slot is available, wait for a host event. Never poll. Read only `arnstack flow brief ID` for each selected assignment.
2. Make each spec self-contained: the target, the change, constraints, what the worker may edit, and the evidence that proves it is done. Say what the deliverable is. Include the goal, item ID, attempt, request ID, base, workspace, remaining budget, and any `projectRules` or matching `projectSkills` paths returned by `flow brief` so the worker applies both the repository's rules/skills and Arnstack's scope/verification rules. Include only relevant, non-secret decisions. Do not give a sub-agent the private state file.
3. Immediately before launch run `arnstack flow reserve ID --compact`. Optionally record known placement via `--provider`, `--model`, `--workspace` and `--tier strongest|standard|fast|inherit` and `--reasoning low|medium|high`. `flow brief ID` returns a `routing` hint. Precedence: what you recorded at reserve, escalation to strongest after two failures, the project role map (`arnstack roles`), then the default: reviews strongest, everything else inherit the parent model. Tests are never defaulted to `fast`. The hint is advisory; record what you actually chose. These are labels, never switches for selecting a live host. The reservation consumes a slot. Match the active entry by ID. Use its request ID for host deduplication if supported.
4. Launch once. Record the real handle with `arnstack flow attach ID ATTEMPT HANDLE`. Follow the host's continuation instructions. Use `flow start ID HANDLE` only to register a known existing session when there is no reservation. Never register another session for the same attempt.
5. On wake, process each result once. A failing test can be a successful investigation. Compare the report to its specific acceptance condition. Record a short report, verify the evidence and accept or reject. Never accept a failing delivery requirement. Recompute readiness after every state change. Report each known usage increment once, even on failed attempts. Stop optional work at the budget.

## Decisions

Record an unresolved question with `flow ask ID KEY "question"`. Use a stable key. Answer from the user's existing direction whenever possible. Use repository evidence and a reversible default for routine choices. Escalate only essential decisions with no safe default after exhausting independent work. Use `flow answer ID KEY "answer"` and convey the answer through the host to any waiting session. Answers are immutable. Replaying the same answer is safe. An answer never approves a permission request.

If status marks a check stale, inspect the changed paths. Restore disposable test output only when safe. For real changes, settle the session, reject the stale result and repeat the check. A stale rejection does not count as a defect. Three consecutive stale rejections stop the check. A reservation cannot attach to changed files. Confirm termination before cancelling it.

A live session keeps its slot. For a settled assignment waiting on an external dependency use `flow block ID ATTEMPT "reason"`, record questions on the blocked item and explicitly reopen it when resolved. A queued item waits for all answers and all prerequisites. Store no secrets in questions or evidence.

## Delegation under a lead

Use one root goal. Give a team lead named children via the plan's `lead` field. The lead owns the contract and reports scoped instructions. Validate them before using `flow delegate LEAD ATTEMPT "scope"` to release the children while the lead runs. Include any incremental lead usage with `--tokens N` on delegate. Reserve every child under this same goal before a host launches it. When the host supports nested delegation and the user authorized it, pass each reservation to the lead and require the actual child handle back. Otherwise the root can dispatch the scoped items itself when authorized. Never launch the same child from both sessions.

When there is only one slot, have the lead return its contract first and accept it before dispatching children. An explicit `after` dependency always requires acceptance. A lead's acceptance covers its own contract only. Integration must depend on the actual child IDs. Keep the final checks independent. Settle active descendants before rejecting or replacing a lead.

## Recovery and cleanup

Keep task outcome, dispatch attempt, and process/resource liveness separate. Silence, a timeout, or unverifiable liveness supplies no proof of exit. A settled task can still have live resources.

- Read `flow history ID` for the affected assignment. Compare the latest attempt, request, workspace, revision and handle with the host's evidence. Use `flow lost ID ATTEMPT "reason"` for uncertain liveness. The slot remains occupied. Recover the original handle with `attach`. Never guess or issue a second launch.
- After confirmed failed launch or confirmed exit without a result use `flow failed ID ATTEMPT "proof"`. Retry only after the cause changes. Use `flow retry ID ATTEMPT "what changed"`, then reserve the same item again. Placement is not inherited.
- Three consecutive failed starts halt dispatch. A worker's own rejected result does not advance that count. Stop automatic retries. Never route around the breaker with a new goal or item.
- For an authorized cancellation stop the exact session through the host. Confirm termination or absence before `flow cancel ID ATTEMPT "proof"`. A stop request alone proves nothing. Leave unrelated work intact. Use `flow reset ID ATTEMPT "authorization"` only for an explicitly authorized restart after a halt or cancellation.
- Use `reject` for an invalid implementation or verification result. After three rejections stop and report. Use `flow reopen ID` on rejected work only with user approval. Reopening an implementation resets the retry count for its downstream checks. Use the host's cleanup policy. Never delete a user's workspace to recover a task.

If the host cannot confirm termination and the user authorizes giving up the assignment, use `flow abandon ID ATTEMPT "reason"`. This releases the assignment slot and fences late results. The process may still be running. Keep its workspace isolated, account for actual host capacity, and settle active children first. Restart only with an authorized `reset` and a fresh reservation.

Record observations with `flow resource ID ATTEMPT live|unknown|stopped "proof"`. Separately record verified teardown with `flow cleanup ID ATTEMPT "proof"`. These commands only append evidence, including for earlier attempts. Cleanup never proves exit. A failed launch leaves any prior observation intact. Check `status --compact` for outstanding resources and `flow history ID` for the complete record. If a resource is marked live or unknown, confirm it stopped before reusing its handle.

## Retrying a result write

Give each `report`, `accept`, `reject` or `failed` write its own optional `--request-id ID` unique within the goal. For example, use `flow report api 1 passing --tokens 50 --request-id api.1.report`. If acknowledgment is lost, repeat the identical command. The recorded receipt prevents a second charge or transition. Changed evidence, usage, action or item conflicts, and an older attempt is stale after a new reservation. Without a receipt, check history before retrying.
