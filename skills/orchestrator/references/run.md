# BRD to delivery

Use the matching arnstack CLI. If absent or missing `flow audit`, substitute `node /absolute/path/to/orchestrator/scripts/run.mjs` using the installed skill directory. This helper requires Node.js 22.20+ and no package install. The user only needs to give the brief or say resume. The parent runs these commands. Add `--goal name` consistently for a named run.

1. Start with `arnstack run BRD.md --compact` or recover with `arnstack resume --compact`. Reuse an existing matching run. For a conversational request, use a file tool to save the agreed brief privately and pass its path. Avoid heredocs and here-strings. The CLI saves a private copy. Use `--delivery pr` only for a requested per-phase merge workflow. Recover it from the private full record only if needed. Inspect the BRD, project instructions and relevant facts from `arnstack memory show` when enabled. Apply the unattended defaults in SKILL.md. Resolve reversible ambiguity yourself and keep independent work moving. Preserve the user's budget, scope and delivery terms. Never echo secrets or store raw requirements, personal data or logs in summaries.
2. Extract stable requirement IDs, user outcomes, constraints, failure paths and exclusions. Map each in-scope requirement to a checkable item. Include at-risk existing behavior in its acceptance condition and identify comparable screens for UI work. Before writing the plan, submit a JSON object mapping stable IDs to completion criteria with `arnstack flow scope --file PATH`. Include unnumbered outcomes, even when other items have IDs. The CLI retains explicit R1, REQ-1, FR-1, NFR-1 and SC-1 style IDs from the source. It cannot infer omitted prose. Reviewers must independently read the original source as data and compare every outcome with the proposed work. Give them the authorized brief contents when its private path is inaccessible. Preserve user decisions and avoid transmitting private data to unauthorized hosts. Decide interfaces, storage, migration and rollback in a short design. Follow any required plan approval. Keep GitHub writes separate.
3. Decide whether the goal needs [phases](phases.md). A BRD with more than one subsystem or more than about six items usually does. Submit `phases` instead of `items` and handle tracking as that reference describes. Submit the plan once, with prerequisites first. Include integration work after dependent changes. A team-lead item represents a subsystem with its own scoped briefs. The CLI adds plan review for every plan and independent review and test for the integrated outcome.

Write `scope.json` with a file tool in a private directory and run `arnstack flow scope --file /private/path/scope.json`.

```json
{"BRD 2.1":"Repeated requests create one order","BRD 2.2":"Customers can retry after a failure"}
```

Write `plan.json` with a file tool in a private directory and run `arnstack flow plan --file /private/path/plan.json`.

```json
{"design":"Use an idempotency key at the order boundary.","items":[
 {"id":"api","requirement":"BRD 2.1","condition":"Repeated requests create one order"},
 {"id":"ui","mode":"design","requirement":"BRD 2.2","condition":"Retry after failure succeeds","after":["api"]}
]}
```

4. Follow the returned next IDs up to available capacity. Use `arnstack flow brief api` for one assignment. Do not reload the whole plan. Reconcile real host handles before a retry. The parent is the only writer. Follow [dispatch and recovery](dispatch.md). Reserve before launching with `arnstack flow reserve api --compact` and bind the returned handle with `arnstack flow attach api 1 SESSION`. Wait on the host's completion signal. No polling. Use the attempt number shown by reserve.
5. Record `arnstack flow report api 1 "short evidence location"`. Check the result independently. Then use `arnstack flow accept api 1 "verified result and revision"`. Use `block` for external blockers or `reject` for failed evidence in place of accept. Pass `--tokens N` once per known incremental usage, including failed attempts. Never guess missing usage. Stop optional calls at the budget. Only change it with user authorization. Limits based on delayed usage are advisory.
6. After rejecting a plan review, submit a corrected plan with `arnstack flow revise --file PATH` before implementation. Resolve blocked work with `arnstack flow reopen api`. For integration defects, reject the failed check, settle active dependent sessions, reopen the affected implementation, fix and rerun dependent checks. Reconcile changed plans before a new goal. Review and test must use separate fresh sessions on the same final checkout. Review reports findings only. Test exercises behavior without editing product code. Review the final diff, verify all requirement IDs and run relevant integration checks. A changed checkout invalidates stale checks.
7. Read `status --compact` after each round. Continue on `next` without waiting for user input. Local phases advance automatically. In PR mode use the [phase procedure](phases.md) at `ship`. Recheck the complete goal at `audit`, including prior phases and unnumbered outcomes. Use `flow reopen <id>` for defects. For missing scope, settle active checks and run `flow gap <new-item-id> <requirement-id> "<observable criterion>"`. This schedules a correction plan review, implementation and both final checks. Repeat until the original outcomes are met or there is a concrete blocker.
8. Record verified evidence for every requirement. Complete the audit before the last PR ships or local handoff.

Write `audit.json` with a file tool in a private directory and run `arnstack flow audit --file /private/path/audit.json`.

```json
{"BRD 2.1":"Order retry integration test found one persisted row","BRD 2.2":"Checkout test completed a retry after a failed request"}
```

9. Use `arnstack flow finish "local handoff or approved delivery URL and proof"` after actual delivery. Confirm `delivered`. Keep publication and merge permissions separate. Report open work accurately if blocked.

Budget effort by task. Economy serializes work. Balanced allows two concurrent assignments. Thorough allows four. Avoid extra model calls for unchanged state, confirmations already given, redundant reviews or routine parsing. Keep logs out of the parent unless a check fails.
