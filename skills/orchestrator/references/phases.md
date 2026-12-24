# Deliver a large goal in phases

Use phases for a BRD or any goal that cannot land as one reviewable PR. Signs: more than one subsystem, more than about six implementation items, a schema or API that later work builds on, or a rollout the user wants to merge in steps. A small goal stays a single-phase plan with `items`.

## Design the phases

- Each phase is one mergeable increment. It leaves the default branch working, passes its own review and test, and can ship as one PR.
- Order phases by dependency. Foundations first, for example storage, then API, then UI. Put risky or blocking decisions in the earliest phase that needs them.
- Keep two to six items per phase. Split a larger phase. Merge a phase with one trivial item into its neighbour.
- Give each phase a short title and goal the user can read in an issue list.
- Map every requirement ID to exactly one phase. Later phases can extend earlier work but never silently redo it.

Write `scope.json` with a file tool in a private directory and run `arnstack flow scope --file /private/path/scope.json`.

```json
{"BRD 2.1":"Orders persist exactly once on retry","BRD 2.2":"Checkout retries succeed"}
```

Write `plan.json` with a file tool in a private directory and run `arnstack flow plan --file /private/path/plan.json`.

```json
{"design":"Idempotent orders, then the checkout screen.","phases":[
 {"id":"data","title":"Order storage and API","items":[
  {"id":"schema","requirement":"BRD 2.1","condition":"Orders persist with an idempotency key"},
  {"id":"api","requirement":"BRD 2.1","condition":"Repeated requests create one order","after":["schema"]}]},
 {"id":"checkout","title":"Checkout screen","items":[
  {"id":"ui","mode":"design","requirement":"BRD 2.2","condition":"Retry after failure succeeds"}]}
]}
```

The CLI adds one plan review for the whole goal and a `<phase>-review` and `<phase>-test` check per phase. In default local mode the next phase opens immediately after both checks pass. Keep working in the same checkout. In `--delivery pr` mode each merge unlocks the next phase. Sub-agents in the same phase work in parallel within the slot limit. The last phase's checks also cover integration with every earlier phase.

## Track the phases on GitHub

Creating issues is a publishing action. Track only with authorization:

- `arnstack run --track github`, or `arnstack init --tracking github` as a standing project choice, authorizes creating and updating the epic and phase issues for this goal.
- Tracking defaults to off. If an older run shows `ask`, use `flow track off` unless tracking is authorized or the user explicitly requested a prompt. Honor an explicit interactive preference once after plan review.
- Tracking never authorizes pushing, opening PRs or merging. Those follow the delivery workflow the user chose.

When tracking is on:

1. Follow the [plan skill's publishing steps](../../plan/SKILL.md#publish-and-verify). The epic body holds the problem, design, phase order and end-to-end acceptance. Each phase issue holds its goal, items with requirement IDs, acceptance conditions and dependencies on earlier phases. Attach each phase issue as a native sub-issue of the epic.
2. Record each URL: `flow track epic <URL>` and `flow track <phase> <URL>`. Status lists any missing links. Look up existing issues before retrying a failed write so a resume creates no duplicates.
3. Link each created issue to the workspace when the host offers it.

## Ship one phase at a time with `--delivery pr`

1. Run the phase's items through dispatch and acceptance as usual. When status shows `ship`, all of that phase's items and checks are accepted.
2. Deliver the phase as one PR with the user's workflow: [full-stop](../../full-stop/SKILL.md) leaves the merge to the user, [full-send](../../full-send/SKILL.md) merges after its own review. Before the last phase ships, complete the whole-goal `flow audit`. The PR body says `Part of <epic>` and `Closes <phase issue>`. Use [file-pr](../../file-pr/SKILL.md) for the branch and body.
3. Wait for the merge with the host's PR watch. No polling. A PR still waiting on a human merge keeps the next phase queued.
4. Right after the merge, and before pulling or switching branches, record it: `flow ship <phase> <merged PR URL>`. This unlocks the next phase. Shipped work is history: later checkout changes do not reopen it, and a defect found later goes into the next phase or a new goal.
5. Update the records using the [reconcile-epic update rules](../../reconcile-epic/SKILL.md#update-the-records). Comment on the phase issue with the PR link and evidence. Update the epic's progress section in place with the shipped count and the next phase. Skip unchanged records.
6. Start the next phase from the updated default branch. Briefs carry the phase title, goal and issue link, plus evidence from the previous phase's checks.

After the last phase ships, status shows `delivery`. Run the final summary, record `flow finish <epic URL and proof>` and close the epic only if the repository's conventions and the user's authorization allow it.

## Recover

- On resume, compare each phase's recorded issue and PR with GitHub. A merged PR without `flow ship` means the parent crashed after the merge. Record it then.
- If a phase PR needs changes, reject the failed check, fix it in the same phase and rerun that phase's checks. The phase stays open until it merges.
- If the plan changes after a phase shipped, start a new goal for the remaining work. Keep the epic and link the new phase issues to it.
