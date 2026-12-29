# Recover a managed assignment

Adapted from Orca's orchestration guide, recovery and worker teardown. Only the root parent writes goal state. Follow host cleanup rules and repeat the goal selector on every command.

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
