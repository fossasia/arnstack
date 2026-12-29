# BRD to delivery

The parent runs `arnstack`. If unavailable or missing `flow audit`, substitute `node /absolute/path/to/orchestrator/scripts/run.mjs` from the installed skill (Node.js 22.20+, no dependencies). If neither works, use a host-private equivalent. Claim recovery only with a durable record. Repeat `--goal name` on every command for a named run.

## Capture and plan

1. Reuse a matching run with `arnstack resume --compact`. Otherwise use `arnstack run BRD.md --compact`. For conversational briefs, save a faithful copy with a file tool in a private directory and pass its path, or send it directly on stdin to `arnstack run - --compact`. Include constraints and unresolved scope. Omit secrets and unrelated chat. Use `--delivery pr` only for requested per-phase PRs. Check relevant project memory when enabled.
2. Map user outcomes and failure paths to observable criteria. Retain explicit IDs (R1, REQ-1, FR-1, NFR-1, SC-1) and assign stable IDs to unnumbered prose the CLI cannot infer. Cover existing behavior at risk and UI reference screens. Respect exclusions. Decide interfaces, storage, migration and rollback. Honor required plan approvals.
3. Write JSON with a file tool in a private directory. Avoid heredocs and here-strings. Submit `arnstack flow scope --file PATH` before `arnstack flow plan --file PATH`, once each. Example scope and corresponding plan follow.

```json
{"R1":"Retries create one order","R2":"Checkout recovers after failure"}
```

```json
{"design":"Use an order idempotency key.","items":[
  {"id":"api","requirement":"R1","condition":"Retries create one order"},
  {"id":"ui","mode":"design","requirement":"R2","condition":"Retry succeeds","after":["api"]}
]}
```

Put prerequisites first and integration after its dependencies. For large briefs (often multiple subsystems or over six items), use [phases](phases.md) instead of `items`. Advance one phase at a time. Keep GitHub writes separately authorized.

## Execute and repair

- Follow [dispatch](dispatch.md) for the ready IDs in `arnstack status --compact`. Start with the automatic fresh, report-only plan review. Compare every outcome against the original source independently. Supply authorized contents if the reviewer cannot access the private path. Resolve plan rejection with `arnstack flow revise --file PATH` before implementation.
- On each result, integrate verified changes and continue on `next`. Use separate fresh review and test sessions independent of authors on the same final checkout. Review reports findings only. Test exercises behavior without product edits. Verify the diff, requirement IDs and integration checks. Reject failures, settle dependent sessions, reopen affected items with `arnstack flow reopen ID`, repair and rerun invalidated checks.
- Local phases advance after verification. At `ship` follow the [phase procedure](phases.md). At `audit` recheck the entire brief including earlier phases. Reopen defects. For missing scope, settle active checks and run `arnstack flow gap ITEM REQUIREMENT "observable criterion"`. Repeat plan review, implementation and both checks.

## Deliver

Before the last PR ships or local handoff, submit verified evidence for every ID with `arnstack flow audit --file PATH`, e.g. `{"R1":"One persisted row after retry","R2":"Checkout recovered in integration test"}`. After actual delivery run `arnstack flow finish "handoff or approved URL and proof"` and confirm `delivered`. Keep raw requirements, logs, personal data and secrets out of summaries.
