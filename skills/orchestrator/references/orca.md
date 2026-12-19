# Orca host

Adapted from Orca's CLI guides. Use only inside an authorized Orca session. Arnstack works without Orca.

## Choose the Run and machine

Load the installed orchestration skill. Resolve the executable as it directs (on Linux bare orca may be unrelated). Substitute that executable for ORCA below. Confirm `ORCA status --json` and fetch `ORCA skills get orchestration` once. Follow that version's capabilities and recovery instructions. Report unavailable orchestration.

Keep one Run per objective and one Task per assignment. For a new local Run use `ORCA orchestration run-create --environment local --objective '<goal>'`. Select the owning Run explicitly. Keep the Run, Task, request, attempt, workspace and Dispatch IDs together privately. Only the parent writes Arnstack state.

- Pin local creation, listing and starts with `--environment local`. Prefer the intended existing workspace. Use `--worktree current` for compatible local edits. Use Orca to create an authorized Git worktree for conflicting edits. Folder projects require an existing workspace.
- For another project or machine, follow the installed placement-and-remote guide. Honor the user's machine and repo choice across the Run. The coordinator lists hosts with `ORCA host list --json` and checks `ORCA project setups --environment local --json` locally and `ORCA project setups --environment <id> --json` for each paired environment. Match the project ID and readiness on each machine. Incomplete reads leave placement unknown. Resolve ambiguity before sending any brief. Keep private material on authorized hosts only.
- The Run stays on the coordinator. A paired start uses `--on <server>` in place of `--environment local`. Select an existing workspace without `--repo`, or use `new-child` or `new-top-level` with `--repo id:<repoId>` from that server's ready Git row. Never use `current` remotely. Verify actual placement and warnings in the receipt. Address remote workers by Dispatch ID only.

## Launch and reconcile

Follow [dispatch](dispatch.md). Write each spec with a file tool. Use `--spec-file`, `--body-file` and `--note-file` for multiline text. Never use heredocs or here-strings. For example, reserve an assignment and start a new local Task once. For an existing Task, replace `--spec-file <path>` with `--task <task_id>`.

```text
arnstack flow reserve <item> --compact
ORCA orchestration worker-start --environment local --run <run_id> --spec-file <path> --worktree current --agent <agent>
arnstack flow attach <item> <attempt> <session_handle>
```

Bind the stable host session handle when available and retain the Dispatch ID for Orca operations. If only a Dispatch ID is exposed, attach it and verify session independence separately. Different Dispatch IDs can reuse the same session. For plan review, review and test, verify fresh session identities against all authors and previous checkers using host evidence. If independence is unverifiable, leave the check open.

For independent starts reserve each item first. Use the installed parallel-start recipe for your shell in batches of up to four within available capacity. Keep a separate private receipt, stderr and exit status per start. Read every receipt even if another start failed. Bind each confirmed Dispatch separately. Follow `next`. Missing or truncated receipts mean unknown outcome. Reconcile with `worker-list --environment local --run <run_id> --include-remote` across all pages, then `worker-show --dispatch <dispatch_id>` and the original request. Keep uncertain launches reserved with `flow lost`. Never launch a duplicate.

When no independent work remains, end the turn for Orca's wake-up. Never poll or steer terminals directly. Reply by message ID and record decisions against the item. Match `worker_done` to the active Task and Dispatch once. Check the outcome and evidence independently before acceptance. A reported failure stays a failure. Even a successful `worker_done` can report defects. Reject the affected check if requirements remain unmet.

## Recovery and terminal reuse

Track three distinct states. A **settled** assignment has an outcome. An **ended** session is dormant and may resume. A **destroyed** process has proven exit. A timeout, `lost`, `unverifiable` or a closed pane leaves exit unproven. Record resource evidence separately with `flow resource ID ATTEMPT live|unknown|stopped "proof"`.

- For related work on an owned Dispatch, prefer `send --to dispatch:<id>` without `--on`. Check the receipt for reuse, resume, fresh context or refusal. Remote continuation requires `orchestration.remote-owned-workers.v1`. Reserve new assignments before sending. Keep independent review and test in distinct fresh sessions on the same integrated revision.
- For explicit local terminal reuse, verify ownership, workspace, settled prior work and idle status. Preserve the selected agent with `worker-keep-open`. Use `worker-start --run <run_id> --task <task_id> --terminal <handle>` with local targeting and omit agent, model, effort and new worktree flags. Leave busy, unknown and user-owned terminals alone.
- On `failedStage`, follow the installed recovery guide. Otherwise follow the CLI's exact recovery action with the input file unchanged. Retry only after settlement, resource reconciliation and a changed cause. Use the same Task with `--retry-of` naming its latest failed Dispatch and explicit placement. A remote retry is limited to its original server or an authorized local retry after settlement. Stop after three consecutive failed starts. Only explicit user direction permits reopening that same Task. After inspecting every retained attempt with `worker-show` and `worker-read` and confirming settlement, the owning coordinator can run `ORCA orchestration task-update --id <task_id> --status ready --run <owning_run_id>` and reserve a fresh attempt. Never reset coordination state to bypass a halt.
- For authorized cancellation use `worker-stop --dispatch <id>`. Confirm exit before recording cancellation. On `stop_unknown` inspect the receipt and worker-show. Only explicit abandonment permits `worker-abandon` and `flow abandon`. These fence work while possibly leaving it running.
- For eligible settled or failed-start resources use `worker-release`. Respect custody and keep-open. Follow receipt recovery for `release_pending` or `release_unknown`, even on exit code zero. Record `flow cleanup ID ATTEMPT "proof"` only after verified cleanup. Never broadly close terminals or delete workspaces.
