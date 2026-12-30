# Arnstack guide

## Quick start

Arnstack adds 34 skills to your coding agent. If you work across several repositories on one laptop, install the skills once for your user account. Each project still has its own settings, memory and progress.

### Install with npm

Use Node.js 22.20 or newer, npm and Git. Run these commands once from any folder on your laptop.

```sh
npm install -g arnstack
arnstack install --global
```

The first command makes `arnstack` available in your terminal. The second installs all skills for Codex, Claude Code and Antigravity under your user account (which T3 Code and standalone sessions share) and connects memory. Add `--dry-run` to preview the changes, `--agent codex` to target just Codex or `--no-memory` to skip the hooks.

Restart your agent session, open any existing or new repository and try `$review Check my changes for regressions.` **You do not need to run setup in each project after a global install.** Other user accounts and other laptops need their own installation.

### Add individual skills to an existing setup

Choose the skills and agents you want. Each command below works on its own.

```sh
npx --yes arnstack@latest install review --agent codex --prefix arnstack-
arnstack install debug test verify --agent codex claude
arnstack install full-send --project --on-conflict rename
```

The first command works without a global CLI. Restart Codex and try `$arnstack-review Check my last commit.` The second installs three skills across projects. The third puts one workflow in the current project. If `full-send` already exists, invoke the new copy as `$arnstack-full-send` in Codex or `/arnstack-full-send` in Claude Code.

Selecting skills by name leaves memory hooks alone. Add `--memory` to a global selection to connect them. Workflows include linked instructions and scripts inside their own folders, so you can install a single workflow without exposing extra skills. You still need the tools used by that workflow. Rerun the same command to update just those skills.

### Use multiple projects

Suppose you work on a web app and an API. After the global install, use the same skills in both. If you want different defaults, run the following from the folder containing the two projects. Replace `web` and `api` with your actual directory names.

```sh
arnstack init ./web --effort economy
arnstack init ./api --learning off
```

The web app now runs one managed assignment at a time. The API skips private fact scanning. These optional commands save preferences under your home directory without installing skills into either repository. Running a managed goal initializes default settings if needed.

Open a terminal in either project to check its settings and current goal.

```sh
arnstack memory show
arnstack status
```

Status needs an existing run. Ask `$orchestrator Resume the current goal.` in that project's agent session to continue work. Two repositories can each have a goal named `main`. Separate clones and worktrees have their own records. See [privacy and storage](#privacy-and-storage).

**Existing project skills and rules stay intact.** Arnstack leaves `AGENTS.md`, `CLAUDE.md`, `.claude/rules/`, `.cursorrules` and existing repo skills untouched. Both `setup` and `install` skip colliding skills from another source by default (`--on-conflict skip`). Pass `--on-conflict rename` (or `--prefix arnstack-`) to install Arnstack's copy alongside an existing skill as `arnstack-<skill>`, or `--on-conflict overwrite` (`--force`) to replace it. Managed briefs surface discovered `projectRules` and `projectSkills` so sub-agents follow repository conventions and local checklists alongside Arnstack checks.

### Choose your scope

| What you want | What to run after installing the CLI |
|---|---|
| All current and future projects | `arnstack install --global` once per user account |
| Different defaults in one project | `arnstack init --effort thorough` in that project |
| Only one project | `arnstack setup` in its root |
| Only a few projects | `arnstack setup ./web` and `arnstack setup ./api` from their parent folder |
| Selected skills in one Git repository | `arnstack install --project --agent codex --skill debug test verify` |

**For project-only use, skip the global skills install.** Preview with `arnstack setup --dry-run` before installing. Setup can create a new directory and install project files, including provider links and a lockfile. Check your Git diff before committing. If a generator needs an empty folder, run it first. A local install does not restrict skills already available globally.

### Try it without a global CLI

Run setup in the current project using npx. This installs project skills without keeping a global CLI. Add `--dry-run` to preview changes.

```sh
npx --yes arnstack setup
```

### Update your skills

When a newer version is available, the global npm CLI shows both versions and asks `Update the global CLI now? [y/N]`. Type `y` to run `npm install -g arnstack@latest` and continue your command with the updated CLI. Press Enter or type `n` to keep using your current version. The offer appears on each interactive run until you update.

If your CLI predates the prompt, update it manually with `npm install -g arnstack@latest`. For a one-off run, use `npx --yes arnstack@latest` in place of `arnstack`.

Arnstack caches successful npm checks for 24 hours. Set `NO_UPDATE_NOTIFIER=1` to skip checks and notices. CI, memory hooks and commands with redirected stderr already skip them. Piped commands, dry runs and commands with `--yes`, `--json`, `--compact` or `--receipt` can show a notice on stderr but never wait for an update decision.

Refresh skills by repeating your original command in the same scope. Keep your agent, skill, prefix and memory options. For example, if you installed only Learn for Codex without hooks, use `arnstack install --global --agent codex --skill learn --no-memory`. Omitting those options selects the defaults and can enable memory hooks. Preview with `--dry-run`, preserve custom edits and restart affected sessions. Repeat project installs in each selected project.

### Ask your agent

Restart the agent session. In T3 Code, select **Restart agent session** and type `$` to pick a skill. Other hosts may use a different picker. Try one of these prompts in chat.

| Goal | Prompt |
|---|---|
| Fix an issue | `$debug Fix #42, add a regression test and keep it local.` |
| Review a PR | `$review Check PR #88 against #42. Report findings here.` |
| Build a feature | `$orchestrator Implement BRD.md with two slots. Keep it local.` |
| Resume | `$orchestrator Resume the current goal and check existing sessions first.` |

**The agent manages the workflow commands.** Use `arnstack status` to check progress. Running `arnstack run` by itself registers the current folder’s `BRD.md`. Ask the agent to perform the work in chat.

See [everyday workflows](#everyday-workflows) for step-by-step diagrams and [commands](#command-reference) for the full CLI.

### Install from GitHub or a checkout

To install the latest published release, use `arnstack` from [npm](https://www.npmjs.com/package/arnstack) (see [v1.0.0](https://github.com/fossasia/arnstack/releases/tag/v1.0.0) and [GitHub Releases](https://github.com/fossasia/arnstack/releases)). To follow the default branch before a release, run `npm install -g github:fossasia/arnstack`.

For local development, run `npm ci` and `npm link` from the Arnstack checkout. Keep the folder in place while using the link. Then run `arnstack setup` from your target project.

## Architecture

![A task goes to a direct session, a team lead or an orchestrator. They use shared skills, host tools and optional private CLI state to return an answer, a verified change or a handoff.](architecture.svg)

| Who does the work? | Use it when | What happens |
|---|---|---|
| **Direct** | You need an explanation, a scoped fix or a review. | One session loads the relevant skill and returns the result. This is the default preference. |
| **Team lead** | Part of the work is small enough to do immediately. | The lead can edit code and assign independent pieces to authorized sub-agents. |
| **Orchestrator** | Work has dependencies, several owners or independent acceptance checks. | The parent plans, assigns and verifies. Sub-agents implement the changes. |

A **sub-agent** owns one assignment. Build, debug and design assignments can change files within scope. Independent review reports findings. Independent testing exercises behavior without editing product code. A fresh session checks the author's work.

The **host** is the coding environment running your agent. It supplies models, permissions, sessions and tools. In T3 Code, Arnstack uses available worktrees, delegation, handoffs, PR watches, check logs and authorized browser or device tools. T3 controls cleanup of its worktrees. On other hosts, the skills use available native tools. If a required check cannot run, the agent should identify the gap.

The **CLI** stores project preferences, tracks assignments and checks transitions. Your host decides what an agent can actually do. Choosing a mode does not grant permissions. You can use individual skills without the CLI running in the background.

[Agent and skill mapping](agents-and-skills.md) · [T3 integration](../skills/orchestrator/references/t3.md) · [Orca integration](../skills/orchestrator/references/orca.md) · [Implementation roadmap](implementation-plan.md)

## Everyday workflows

Pick the outcome you want. The examples use a fictional orders project. Replace issue and PR numbers with ones from your repository. Skill names describe the procedure a session follows. **Using four skills can still mean one agent.**

In the diagrams, follow the arrows from the top. **Navy** marks coordination and key checks. **Amber** shows a wait, correction or retry. **Green** shows a completed outcome.

- [Fix an issue and open a PR](#fix-an-issue-and-open-a-pr)
- [Triage several issues with a team lead](#triage-several-issues-with-a-team-lead)
- [Build a feature from a BRD](#build-a-feature-from-a-brd)
- [Ship a large BRD phase by phase](#ship-a-large-brd-phase-by-phase)
- [Review a PR and handle a failed check](#review-a-pr-and-handle-a-failed-check)
- [Resume a half-finished epic](#resume-a-half-finished-epic)
- [How many sub-agents run?](#how-many-sub-agents-run) · [How review works](#how-review-works)
- [Recover an interrupted assignment](#recover-an-interrupted-assignment) · [Decisions and nested assignments](#decisions-and-nested-assignments)
- [Token budget and dispatch](#context-and-token-use) · [Delivery and merge decisions](#choose-how-far-to-take-a-change)

### Fix an issue and open a PR

```text
$debug Solve issue #42 in this repository. CSV exports lose the filters
when I move to page 2. Add a regression test, verify the fix and use
$file-pr to open a PR linked to #42. Leave it open for me.
```

**Expected shape: one session, zero sub-agents.** The bug, test and fix share one code path. The same session can follow each procedure below. This is an example sequence you can request, rather than an automatic chain triggered by `$debug`.

![Debug the issue, add a failing test, fix it and verify. A failed check returns to diagnosis. Stop locally or open the requested PR.](flows/issue.svg)

<details>
<summary>What to check at each step</summary>

| Step | Skill or tool | What the session does |
|---|---|---|
| Establish scope | Host GitHub tools | Read #42, discussion, existing PRs and contribution rules. Confirm whether the export should contain all matching rows or only the current page. |
| Reproduce | `debug` | Filter by paid orders, move to page 2 and export. Compare the list and export requests to see where the filter disappears. |
| Protect the behavior | `test` | Add a case with paid and unpaid rows across two pages. Confirm it fails because the export includes an unpaid row. |
| Fix | `build` | Reuse the filter serialization already used by the list request. Leave unrelated pagination code alone. |
| Prove it | `verify` | Run the failing case again, check unfiltered export and run the relevant suite. Say whether the browser path was exercised. |
| Deliver | `file-pr` | Inspect the diff, check for an existing PR, link #42 and summarize the evidence. Return the PR URL. |

</details>

For a local patch, replace the last sentence with “Keep changes local. Do not push.” For a fork-only contribution, start with `$work-later Solve upstream issue #42 in my fork`. To request independent review, specify a fresh session or use the managed workflow below.

### Triage several issues with a team lead

```text
$orchestrator Use team-lead mode for issues #42, #43 and #57.
Group related fixes, use at most two sub-agents at once and keep changes local.
```

The lead reads the issues and linked PRs. It finds that #42 and #43 both lose the same filter, while #57 concerns duplicate receipt emails. The lead can handle the classification immediately. The two fixes require separate investigations.

![The lead groups issues 42 and 43 together. A plan reviewer checks ownership and can request regrouping. Independent fixes run together before verification.](flows/triage.svg)

<iframe data-explainer loading="lazy" title="Animated walk-through: from a problem report to a pull request" src="explainer/issue-triage.html?embed"></iframe>

[Open the animation full screen](explainer/issue-triage.html)

| Owner | Skills | Assignment and evidence |
|---|---|---|
| Parent acting as team lead | `orchestrator` with the [team-lead rules](../skills/orchestrator/references/team-lead.md), `verify` | Group the issues, check for overlapping files, assign work and reconcile results. |
| Sub-agent A | `debug`, `test`, `build` | Fix #42 and #43 together. Return the failing and passing filter cases for both entry points. |
| Sub-agent B | `debug`, `test`, `build` | Fix #57 in the receipt handler. Replay an event twice and demonstrate that only one email is queued. |

Three issue numbers yield **two implementation assignments**. If both require the same shared module, the lead can combine the work or sequence it. The parent handles status, decisions and the final summary. An authorized multi-item plan also gets a fresh plan review before implementation. A file-backed run adds the final checks described below.

### Build a feature from a BRD

Suppose `BRD.md` asks for filtered CSV export, a visible retry when a download fails, and identical results from the API and dashboard. Start in chat:

```text
$orchestrator Implement BRD.md. Use up to two sub-agents at once.
Check the plan first, then independently review and test the integrated result.
Keep delivery local and tell me which requirements passed.
```

The parent reads the business requirements document (BRD) and the current export path. It checks relevant project facts with `learn` if enabled. It settles the endpoint, filter names, CSV format and error response before splitting work. A separate `$plan` session is useful if you want to review alternatives or publish issues first.

**One possible schedule with two slots** is shown below. The labels A–F identify example sessions. They are not additional agent types or model names.

![The parent revises a rejected plan. API and UI work run together, then integration, independent review and testing. A defect reopens affected work before handoff.](flows/brd.svg)

<iframe data-explainer loading="lazy" title="Animated walk-through: from a requirements document to a pull request" src="explainer/brd-to-production.html?embed"></iframe>

[Open the animation full screen](explainer/brd-to-production.html)

<details>
<summary>Acceptance criteria for sessions A–F</summary>

| Round | Session and item | Skill | What must be true before the parent accepts it |
|---|---|---|---|
| 1 | A · `plan-review` | `review` | The plan covers the BRD, including empty exports and failed downloads. The API and UI can work independently against the agreed contract. |
| 2 | B · `api` | `build`, `test` | The endpoint respects permissions and filters. Quoted fields and an empty result produce valid CSV. |
| 2 | C · `ui` | `design`, `build` | The dashboard sends the current filters and handles loading, error and retry against a fixture of the agreed API. |
| 3 | D · `integrate` | `build`, `verify` | After B and C pass, the real endpoint and dashboard work together. A retry retains the filters. |
| 4 | E · `review` | `review` | A fresh session checks the integrated diff against the BRD and reports concrete defects without editing. |
| 4 | F · `test` | `test` | A different fresh session exercises the working feature, including an empty result, a failed request and a retry. |

</details>

The parent uses `verify` throughout. It checks evidence before accepting each result, records the handoff and says which requirements remain open. In this example **six assignments run in four rounds, with at most two active at once**. The orchestrator is the parent. If the API contract is still changing, the UI may need to wait for the API instead.

<details>
<summary>See the exact plan and CLI output for this example</summary>

The parent normally runs these commands. To reproduce the schedule manually, use a fresh goal in a checkout containing `BRD.md`. Do not submit a second plan if the agent already registered one.

```sh
arnstack run BRD.md --goal orders --parallel 2
arnstack flow plan --file /private/path/plan.json --goal orders
```

Save this JSON privately as `plan.json` before running the commands above. Substitute its actual path.

```json
{
  "design": "Agree on filter parameters and the CSV response first. Use a matching UI fixture until integration.",
  "items": [
    {"id":"api","mode":"build","requirement":"R1","condition":"Export only authorized matching orders, including quoted and empty cases"},
    {"id":"ui","mode":"design","requirement":"R2","condition":"Show a retry action and preserve filters after a failed download"},
    {"id":"integrate","mode":"build","requirement":"R3","condition":"The dashboard downloads the same rows as the API after retry","after":["api","ui"]}
  ]
}
```

The CLI inserts `plan-review`, `review` and `test`. At the start of each round, before its assignments start, `arnstack status --goal orders` can show these successive summaries:

```text
orders · work · 0/6 · next plan-review
orders · work · 1/6 · next api, ui
orders · work · 3/6 · next integrate
orders · work · 4/6 · next review, test
orders · audit · 6/6 · compare original goal and record evidence with flow audit
orders · delivery · 6/6 · verify delivery and record handoff
```

At audit, compare the checkout with the original brief. Pipe a JSON object of evidence keyed by R1, R2 and R3 to `arnstack flow audit --goal orders`. Record any missing outcome with `flow gap` and complete the additional work first.

Use `arnstack flow brief ui --goal orders` to retrieve only the UI assignment and its prerequisites. See [agent commands](#context-and-token-use) for reporting results and retries.

</details>

### Ship a large BRD phase by phase

A BRD that spans several subsystems or can't merge as one reviewable PR runs in phases. By default, verified phases advance locally in one checkout. For separate merged PRs use `--delivery pr`. The following example uses that mode.

```text
$orchestrator Implement BRD.md in phases. Track it on GitHub and use $full-stop for each phase PR.
```

![Split the BRD into phases and open an epic with one issue per phase. Sub-agents build the current phase, fresh sessions review and test it, and it ships as one PR. After the merge the orchestrator updates the issues and starts the next phase.](flows/phases.svg)

1. **Plan.** The parent splits the BRD into ordered phases. Each phase is one mergeable increment with two to six items, for example storage and API first, then the checkout screen. One plan review checks the whole phased plan.
2. **Track.** With authorization, the parent opens a parent epic and one sub-issue per phase, linked as native sub-issues. It records each URL with `flow track`. Without authorization it skips tracking and continues locally.
3. **Build one phase.** Sub-agents work on the current phase's items in parallel. Later phases stay queued. The phase gets its own independent `<phase>-review` and `<phase>-test`.
4. **Ship.** The phase goes out as one PR saying `Part of #epic` and `Closes #phase`. The delivery workflow you chose decides who merges. After the merge the parent runs `flow ship <phase> <PR URL>`, comments on the phase issue and updates the epic's progress.
5. **Next phase.** The next phase starts from the updated default branch. The last phase's checks also cover integration with earlier phases. After the last phase ships, the parent finishes the goal.

```text
shop · work · 1/8 · phase data (0/2 complete) · next schema
shop · ship · 5/8 · phase data (0/2 complete) · deliver data as one PR, then flow ship data <merged PR URL>
shop · work · 5/8 · phase checkout (1/2 complete) · next ui
shop · delivery · 8/8 · verify delivery and record handoff
```

Tracking authorizes issue writes only. Pushing, PRs and merges follow `full-stop`, `full-send` or a local handoff. See the [phases reference](../skills/orchestrator/references/phases.md) for the plan format and recovery.

### Review a PR and handle a failed check

```text
$review Review PR #88 against issue #42. Report findings here.
Check pagination, permissions and retry behavior. Do not edit or post.
```

The reviewer compares the current head with the actual base and follows filters through the request and export handler. A useful finding identifies the trigger, location and consequence. For example, “The retry handler rebuilds the URL without the paid filter. After one failed request, retry exports unpaid orders too.” The reviewer should include the actual file and line and distinguish a reproduced failure from a suspected one.

![A direct review stops after reporting. In a managed run the parent checks two independent reports, reopens faulty work, integrates the fix and repeats both checks.](flows/review.svg)

For a managed run, suppose F reproduces this defect after E finished reviewing. The parent rejects the failed test attempt with the reproduction, lets any active dependent work settle and reopens `ui`. That requeues integration and downstream checks. The API result can stand if its contract still holds. After the fix, the parent requests fresh review and test sessions on the integrated change. A passing result on the previous checkout cannot close the new attempt.

For an existing PR, you can instead ask `$takeover Fix the confirmed retry bug on PR #88`. After verifying the fix, use `$babysit-pr` to monitor checks and feedback. Ask explicitly before expecting any public review or merge.

### Resume a half-finished epic

```text
$reconcile-epic Review epic #100 and its child issues. Report only.
Show which PRs reached main, which need changes and what to do next.
```

![Separate delivered work from changes merged only to a feature branch and open PRs. Report blockers, then stop, hand off or continue when requested.](flows/epic.svg)

1. `reconcile-epic` follows the linked issues and PRs. A PR merged into a feature branch can still be waiting for delivery to the default branch.
2. The session checks the current diff, CI and unresolved feedback for each open PR. It separates verified defects from missing checks or pending review.
3. The parent returns a progress summary and the next dependency to unblock. If you authorize public updates later, `leaving-pr-comments` guides review wording.
4. Use `handoff` to transfer the summary or `takeover` to continue a specific branch. For a managed run, use `arnstack resume --goal orders` in the same checkout and reconcile live handles before assigning replacements.

### How many sub-agents run?

**The agent judges complexity. The CLI enforces limits on registered assignments.** There is no numeric complexity score, automatic model picker or fixed number of agents per issue.

![Use one session for a scoped fix. A lead handles small items and delegates larger ones. Managed plans add independent review and testing, with extra plan review for multiple items.](flows/scope.svg)

| Decision | Current rule |
|---|---|
| Keep work in one session? | Prefer direct mode for a scoped task. A team lead keeps a small item when it has one acceptance condition, fits in the current turn and requires no outside wait. |
| Split it? | Give each substantial outcome a clear owner and a check. Group steps of the same change. Separate work that can proceed independently. A subsystem lead is useful only when it owns several related tasks. |
| What can start now? | All prerequisites must pass, decisions must be resolved and any lead must release the assignment. Reserved, uncertain, running and reported attempts occupy slots. |
| How many slots? | Economy allows 1, Balanced 2 and Thorough 4. Override with `--parallel 1` through `--parallel 12` when starting a run. These are ceilings per goal. |
| What can reduce that number? | Available host sessions, permissions, overlapping edits and reported token usage. Once the configured budget is reached, the CLI pauses new starts. |

For example, with a cap of four, two running assignments and one report awaiting acceptance, only **one** slot is free. Even that slot stays idle when no dependency is satisfied. The CLI lists ready IDs. The parent reserves slots before launch and registers host handles afterward. A managed run with one implementation item has four assignments including plan review, final review and test. Retries can require more sessions.

The [assignment guide](../skills/orchestrator/references/assignment.md) adapts Kiro Crew's [issue triage](https://github.com/kirodotdev/KiroCrew/blob/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/builtin_skills/goal-conductor/references/work-items.md) and [capacity guidance](https://github.com/kirodotdev/KiroCrew/blob/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/builtin_skills/goal-conductor/references/round-0.md). Crew can query its own runtime for capacity. Arnstack relies on the host for availability and the CLI for the configured cap.

### How review works

The [two-pass checklist](../skills/review/references/checklist.md) adapts gstack for read-only review. First trace permissions, data changes, races, retries and approval checks. Then examine regressions, performance, UI behavior, test quality and packaging where relevant. Every review checks **what should still work**. Follow changed code into existing callers and check for side effects such as extra writes, duplicate notifications or stale data. A reviewer reports the affected paths and evidence gaps. In managed runs the tester exercises those paths and the parent checks the results before accepting.

**Security review** goes deeper when a change affects payments, rewards or sign-in, including through shared code. For example, a retry change could charge a customer twice or grant the same reward twice. A wording change that only mentions payments gets the usual checks.

You can also ask for deeper checks on any change. Try `$review Do a security review of the export endpoint. Check who can download another team's data.` The same reviewer traces permissions, consent and validation from input to the affected action and reports evidence and gaps. Direct and managed reviews need no extra agent or CLI flag.

**For UI changes**, compare the affected screen with the closest existing example. Reuse shared components, design tokens and interaction patterns wherever they fit. If a new pattern is necessary, explain why and check other consumers of shared styles and controls. Source inspection can establish reuse. Visual claims require rendered evidence.

For example, a new export retry should use the dashboard’s existing error and retry controls, preserve keyboard focus and produce a single download. Verify that unfiltered exports still work and that other screens using the same control retain their behavior.

| Request or stage | Who checks it | What the result means |
|---|---|---|
| Direct `$review` | The current session | A report of findings. Ask for a separate session if you need independence from the author. |
| Every managed plan | A fresh sub-agent using `review` | Checks requirements, assumptions and dependencies before implementation. A rejected plan can be revised before coding starts. |
| Managed final review and test | Distinct sub-agents using `review` and `test` | One inspects the diff. The other exercises behavior. Neither edits product code. Both are required even for one implementation item. |
| Parent acceptance | The orchestrator using `verify` and relevant host checks | Checks the reported evidence against the original condition. A report alone does not pass. |
| `$agy-loop`, `$full-stop` or `$full-send` | Gemini through Antigravity | A separate review workflow. The parent verifies findings, fixes confirmed issues and asks a fresh reviewer to recheck the current diff, up to three rounds by default. |

The CLI checks distinct recorded handles, attempt numbers, dependencies and the checkout snapshot. The host supplies the real sessions. The parent decides whether the evidence proves the outcome. For example, a green unit test cannot establish that the browser displayed the right download. The optional [acceptance helpers](../skills/orchestrator/references/acceptance.md) check specific conditions when invoked. They do not run every project test automatically.

Arnstack keeps both final checks in managed runs. [Crew's original review procedure](https://github.com/kirodotdev/KiroCrew/blob/744a5d68bf75f8a4e5f2ab7f3f7e2b6fc5a035b9/src/kiro_crew/builtin_skills/goal-conductor/references/verify-done.md) allows a lighter path for single items and work already reviewed by CI. Use direct mode for a quick fix when you do not need the managed process.

### Choose how far to take a change

![Local work and opening a PR stop where requested. Full workflows require Gemini review, fixes and fresh checks. Full-stop leaves the PR open and full-send merges only when authorized and ready.](flows/delivery.svg)

| Chat request | Expected stopping point |
|---|---|
| `$review Check this branch.` | Findings in chat. No edits or public comments. |
| `$file-pr Open a PR for these changes.` | A PR is open for review. |
| `$babysit-pr Watch PR #42.` | The agent reports readiness or a blocker and leaves merging to you. |
| `$full-stop Prepare this branch for me to merge.` | The agent handles review, fixes, publication and monitoring. It leaves the PR open without auto-merge. |
| `$full-send Take this change through merge.` | The agent merges only after the required evidence, review and repository checks pass. |
| `$work-later Solve issue #42 in my fork.` | Both branches of the PR stay in your fork for later promotion. |

**Use full-send only when you intend to authorize a merge.** Full-stop can still commit, push, rebase and change PR settings. For local-only work, ask to keep changes local. GitHub workflows require the relevant repository access. Full-send and full-stop require the configured Antigravity Gemini review through `agy-loop`. Missing review access leaves that step blocked.

### Switch sessions or providers

Ask `$handoff` to summarize the goal, decisions, current state and remaining work. In the next session use `$takeover` with the handoff, branch or PR. For a managed run, use `arnstack resume` in the same checkout. Check which tasks are still running before assigning replacements.

## AI code review for regressions

How do you get a coding agent to catch a regression before you merge? Ask it to follow a changed value into a caller, show an input that breaks the old contract, and give you a test you can run. Arnstack’s [review skill](../skills/review/SKILL.md) turns that request into a reusable, read-only review for Codex, Claude Code and other agents that support skills.

### Try a review without installing anything

Here’s a small JavaScript change. The orders page starts at page 1. Its API expects an offset measured in rows. Paste the example and prompt into a chat to see whether your agent can find a concrete failure.

```diff
 function listOrders(page, limit) {
-  return fetchOrders({ offset: (page - 1) * limit, limit })
+  return fetchOrders({ offset: page - 1, limit })
 }
```

```text
Review this diff. Pages start at 1 and the API offset counts rows. Trace what the caller sends for two consecutive pages. Give me one failing input, the expected and actual values, and one test to keep. Only report what the diff supports.
```

### Check the finding

With 20 rows per page, page 1 starts at offset 0 in both versions. A first-page test passes. Page 2 should start at offset 20, but the changed version sends 1. On a stable dataset of at least 40 rows, the second page repeats 19 rows from the first.

Save this example as `example.cjs` and run `node example.cjs`. The first assertion passes and the second fails. Restore the multiplication by `limit` and run it again. Both should pass.

```js
const assert = require('node:assert/strict')
const fetchOrders = options => options
function listOrders(page, limit) {
  return fetchOrders({ offset: page - 1, limit })
}
assert.equal(listOrders(1, 20).offset, 0)
assert.equal(listOrders(2, 20).offset, 20)
```

### Use it on your next change

For one small diff, the prompt above may be enough. If you review changes across repositories, [install just the review skill](https://fossasia.github.io/arnstack/#try) or [use it in ChatGPT](#use-arnstack-with-chatgpt). Ask your agent to inspect a real caller and the existing tests.

```text
$review Review my last commit for regressions. Trace a changed value into a caller. Cite the relevant lines and give me a check I can run. If you can’t verify a claim, say what’s missing. Don’t edit files or post comments.
```

A chat that only sees a diff cannot verify the rest of the repository. Supply the relevant files or work with an agent that has repository access. Ask for a [debugging workflow](#fix-an-issue-and-open-a-pr) if you want to reproduce and fix a confirmed issue.

[Report what the review caught or missed](https://github.com/fossasia/arnstack/issues/new?template=first-run.yml) without including private code. If you’d use it again, [star Arnstack on GitHub](https://github.com/fossasia/arnstack).

## Skill catalog

Each name links to the instructions the agent reads. These are **chat skills**. For example, use `$debug` in chat rather than typing `arnstack debug` in a shell.

### Use Arnstack with ChatGPT

For a one-off review, give ChatGPT a diff you can share and the [review instructions](../skills/review/SKILL.md) with their [checklist](../skills/review/references/checklist.md). Try this prompt.

```text
Review this diff using Arnstack’s review checklist. Trace one changed behavior to a caller or test. Cite the line that supports each finding. If you need another file, ask for it. Report only.
```

If your workspace [supports skill uploads](https://help.openai.com/en/articles/20001066-skills-in-chatgpt), [download the review skill](https://fossasia.github.io/arnstack/.well-known/agent-skills/review.zip) and inspect the instructions and checklist. In ChatGPT, open **Skills → Add → Upload from your computer**. After installation, ask for an Arnstack review and supply the diff. The skill does not grant access to private repositories.

### Discover skills from a coding agent

To list available skills without installing them, run the following in a terminal with Node.js 22.20+ and npm.

```sh
npx --yes skills@1.11.0 add https://fossasia.github.io/arnstack/ --list
```

Use the [project review trial](https://fossasia.github.io/arnstack/#try) to install just one skill. For automated discovery, the [Agent Skills index](https://fossasia.github.io/arnstack/.well-known/agent-skills/index.json) lists descriptions, relative ZIP URLs and SHA-256 digests. Each ZIP includes linked skills as supporting files under `references/related/` when needed. Only the selected skill is installed. Your host still needs the tools and permissions required by the workflow, such as GitHub access for pull requests and Antigravity for Gemini reviews. The [plain-text guide](https://fossasia.github.io/arnstack/llms.txt) links to each skill’s source. Check the required tools before choosing a workflow. For example, a chat with only an attached diff can review that diff, while running tests requires a working checkout and a shell.

### Engineering and coordination

| Skill | Use it to |
|---|---|
| [plan](../skills/plan/SKILL.md) | Walk through a feature and draft an epic with linked tasks. |
| [orchestrator](../skills/orchestrator/SKILL.md) | Coordinate a goal, assign sub-agents and verify evidence. |
| [build](../skills/build/SKILL.md) | Implement a scoped change using repository conventions. |
| [debug](../skills/debug/SKILL.md) | Reproduce a failure and test a root-cause hypothesis. |
| [design](../skills/design/SKILL.md) | Work through interface states, accessibility and first-use usability. |
| [test](../skills/test/SKILL.md) | Exercise behavior independently or write regression tests when assigned. |
| [review](../skills/review/SKILL.md) | Check assumptions, plans and diffs for concrete defects. |
| [verify](../skills/verify/SKILL.md) | Match completion claims to fresh evidence. |

### GitHub and delivery

| Skill | Use it to |
|---|---|
| [file-pr](../skills/file-pr/SKILL.md) | Check the branch and open a concise PR. |
| [babysit-pr](../skills/babysit-pr/SKILL.md) | Watch continuous integration (CI) and review feedback until handoff. |
| [full-stop](../skills/full-stop/SKILL.md) | Prepare a reviewed PR for a human merge. |
| [full-send](../skills/full-send/SKILL.md) | Carry an explicitly authorized change through merge. |
| [work-later](../skills/work-later/SKILL.md) | Prepare a fork-only PR. |
| [modernise](../skills/modernise/SKILL.md) | Reassess an older PR and update its branch when appropriate. |
| [agy-loop](../skills/agy-loop/SKILL.md) | Get Gemini review through Antigravity, fix findings and recheck, up to three rounds by default. |
| [leaving-pr-comments](../skills/leaving-pr-comments/SKILL.md) | Format authorized GitHub comments. Use `no-att` or `no attribution` to omit the attribution note. |
| [reconcile-epic](../skills/reconcile-epic/SKILL.md) | Reconcile linked issues, merged work, open PRs and outstanding decisions. |

### Context, learning and handoff

| Skill | Use it to |
|---|---|
| [learn](../skills/learn/SKILL.md) | Inspect or refresh private project facts and investigate corrections. |
| [handoff](../skills/handoff/SKILL.md) | Prepare a compact transfer document for the next session. |
| [takeover](../skills/takeover/SKILL.md) | Continue a branch, PR or previous agent's work. |
| [improve](../skills/improve/SKILL.md) | Audit a codebase and prioritize changes without editing its source. |
| [in-your-own-words](../skills/in-your-own-words/SKILL.md) | Check that the agent understands your goal before acting. |
| [teach](../skills/teach/SKILL.md) | Learn a codebase through architecture and real execution paths. |
| [teach-coursework](../skills/teach-coursework/SKILL.md) | Study a subject or work through an assignment from first principles. |

### Audits and evaluations

Start with a local report. Specify which repositories, machines, records and time window the agent may inspect. External access and destructive actions need explicit permission for the action and target. A proposed PR stays local until you authorize publication.

| Skill | Use it to |
|---|---|
| [agent-history](../skills/agent-history/SKILL.md) | Check whether each agent profile keeps six months of session history and preview fixes. |
| [compute-audit](../skills/compute-audit/SKILL.md) | Trace CPU and memory pressure in agent workflows and measure resource savings. |
| [tool-latency](../skills/tool-latency/SKILL.md) | Measure how much tool calls delay an agent, accounting for overlapping work. |
| [agent-evals](../skills/agent-evals/SKILL.md) | Reproduce recurring agent failures in sanitized fixtures and compare fixes. |
| [runtime-performance](../skills/runtime-performance/SKILL.md) | Profile a user action and verify speedups under normal and adverse conditions. |
| [app-costs](../skills/app-costs/SKILL.md) | Trace application spending and latency to requests, queries and background jobs. |
| [ci-performance](../skills/ci-performance/SKILL.md) | Compare CI wall time, runner usage and estimated 30-day savings. |
| [slop-audit](../skills/slop-audit/SKILL.md) | Check every source and test file for redundant code and challenge each finding without editing. |
| [triage-backlog](../skills/triage-backlog/SKILL.md) | Review open issues and PRs and present a proposed closure list for approval. |
| [test-audit](../skills/test-audit/SKILL.md) | Identify flaky or redundant tests while protecting tests that caught regressions. |

```text
$tool-latency Use the attached trace to estimate blocked time. Flag gaps and keep the analysis local.
```

```text
$ci-performance Compare the supplied CI runs. Separate queue time from billed minutes. Draft proposals only.
```

```text
$triage-backlog Review this backlog export. Show uncertain cases first. Do not post or close anything.
```

## Command reference

### Installation and project setup

| Command | Effect |
|---|---|
| `arnstack setup [directory]` | Initialize private settings and install all project skills. Defaults to the nearest initialized project or Git root, then the current folder. |
| `arnstack setup --dry-run` | Preview the root, settings and agents. Add `--agent` once per target, or set `--mode`, `--effort` and `--learning` as with init. |
| `arnstack --help` or `-h` | Print command syntax. |
| `arnstack --list` or `-l` | List the bundled skills without installing them. |
| `arnstack install --global` or `-g` | Install for the current user. Running `arnstack` alone also starts a global install. |
| `arnstack install --project` | Install at the nearest initialized directory or Git root, including from a nested folder. |
| `arnstack install <name> ...` | Install just the named skills. `arnstack install review debug` and `arnstack --skill review debug` are equivalent. The short flag is `-s`. |
| `arnstack --list-agents` | List the agent names recognized by the installed Skills library and Arnstack shortcuts. |
| `--agent` or `-a` | Choose one or more targets. Defaults to `codex`, `claude-code` and `antigravity-cli`. Shortcuts include `claude`, `agy`, `gemini` and `kiro`. Some agents share the same skills directory. |
| `--memory` or `--no-memory` | Connect or skip memory hooks for a global install. Only a full global install connects them by default. Skipping leaves existing hooks in place. |
| `--on-conflict` | Choose `skip` (default, keep existing non-Arnstack skills), `rename` (install colliding skills as `arnstack-<skill>`) or `overwrite`. |
| `--prefix <str>` | Install selected skills with a name prefix such as `--prefix arnstack-`. |
| `--dry-run` | Preview target root, skills, project guidance and collisions without writing files. |
| `--yes` or `-y` | Confirm installation without a prompt. Required for unattended project installs. |
| `arnstack init [directory] --dry-run` | Preview the root and settings without creating files. |
| `arnstack init [directory]` | Create the directory if needed and save private settings. Run again to change individual preferences. |

Choose one scope per install. **Omitting scope on `install` defaults to global**, even inside an initialized project. A global install can use a shared copy in `~/.agents/skills/` and provider links or a single agent’s own directory. A project install can create `.agents/skills/`, provider directories and `skills-lock.json`. Check the diff before committing because lock entries can reference local source paths, including self-contained copies under `~/.cache/arnstack/`.

`init` sets preferences independently of skill installation. Without a directory it uses the nearest initialized ancestor or Git root, falling back to the current folder. Use an explicit path for a subproject. A nested Git repository has its own scope.

```sh
arnstack init --mode team-lead --effort balanced --learning private
```

| Preference | Default | Alternatives |
|---|---|---|
| `--mode` | `direct` | `team-lead`, `orchestrator` |
| `--effort` | `balanced` (2 concurrent assignments) | `economy` (1), `thorough` (4) |
| `--learning` | `private` | `review`, `off` |

Effort sets the default concurrency for new managed runs. It does not select a model or change its reasoning settings. Older `conductor` mode values and skill install requests resolve to `orchestrator`. Use the new name in chat.

### Local task queues

Use [the queue guide](queue.md) for concurrent local execution with Codex and Claude Code. Run `arnstack queue plan backlog.yaml` to preview the assignments and tests, then `arnstack queue doctor backlog.yaml` to check installed CLI capabilities. After review, `arnstack queue run backlog.yaml` requests approval and launches isolated worktrees, verification and fresh review sessions. Tests run with your OS permissions. Use a disposable environment for untrusted code.

Track progress with `arnstack queue list` and `arnstack queue status <run-id> --watch`. Resume interrupted work with `arnstack queue resume <run-id>`. This executor keeps its own private run history. It never publishes branches.

### Resumable runs

A run records requirements, dependencies, assignments and outcomes for a goal. The source can be a short task file. A formal BRD is unnecessary. Try the following in a disposable project:

```sh
arnstack init ./export-demo
cd export-demo
printf '%s\n' 'Export filtered orders to CSV. Quote commas. Keep headers when empty.' > task.md
arnstack run task.md --goal export --parallel 2 --budget 40000
arnstack status --goal export
```

The initial status looks like this:

```text
export · plan · 0/0 · $orchestrator resume --goal export
```

**Paste `$orchestrator resume --goal export` into your coding agent in the same folder.** The terminal command prepares the record. Without `--host`, this BRD command never contacts a model. The agent reads the file, designs the solution and submits the plan. The initial `0/0` means the agent has yet to register any items.

| Command or option | How it works |
|---|---|
| `arnstack run [file]` | Register a goal using a nonempty file up to 4 MiB. Defaults to `BRD.md` in this folder. Keep it in place. |
| `--goal <name>` | Use a named goal instead of `main`. Start with a lowercase letter and use up to 48 lowercase letters, digits, underscores or hyphens. Repeat this flag on subsequent commands for that goal. |
| `--parallel <N>` | Set 1–12 concurrent assignments when creating the run. |
| `--budget <tokens>` | Pause new assignments when reported usage reaches this total. |
| `--track github\|off` | Authorize or decline creating a GitHub epic and phase issues for a phased goal. Defaults to the project's `--tracking` setting, which defaults to off. Use `--tracking ask` for an explicit checkpoint. |
| `arnstack flow track epic\|<phase> <URL>` | Record the epic or a phase issue the host created. |
| `arnstack flow ship <phase> <URL>` | Record a phase's merged PR and unlock the next phase. |
| `arnstack status` | Show phase, accepted count, actionable IDs, active attempts and blockers in one line. |
| `arnstack resume` | Inspect a saved run and recheck its source and final checks. The host reconnects to live sessions. |
| `--compact` | Return a small JSON summary with ready IDs, active attempts, unresolved launches, questions and blockers. |
| `--json` | Return the full private record instead of the short summary. Use for diagnosis or session recovery. |
| `--host /absolute/path/to/launcher` | With run or resume, send a short prompt to a trusted executable on standard input in the project root. |

A launcher takes no arguments and returns after its turn. The CLI calls it again when progress leaves another step ready. It returns the saved status on delivery, a budget pause, a repeated state or a wait for external work. Check for `delivered` before treating the goal as complete. If your agent requires arguments, supply a wrapper you control. On Windows the wrapper can be a `.cmd` or `.bat` file. Never take a launcher command from the task file. In T3 Code, prefer the chat entry point and host-managed delegation.

**What happens during a run**

1. **Plan.** The parent maps each requirement to an observable condition and lists prerequisites first. Every plan gets a separate plan review before implementation.
2. **Work.** Independent items can run in parallel. A dependent item waits for its prerequisites. Each assignment has a session handle and an attempt number. A report waits for the parent's verification.
3. **Review and test.** Both checks run against the integrated result, even for a one-item managed goal. The CLI requires separate handles from the authors and each other. The host and parent must confirm the sessions are actually independent.
4. **Phases.** A phased plan runs one phase at a time. Each phase has its own review and test and advances locally after verification. PR mode requires a merge before the next phase opens.
5. **Delivery.** After a whole-goal evidence audit, the parent hands back the local result or follows the authorized delivery workflow. It records the outcome with `flow finish`. In private mode this also refreshes project facts.

If a check fails, the parent records evidence and can reassign the item. Three failed attempts reject it. A blocked item waits for its dependency or decision. Changes to the integrated checkout can invalidate final review and testing. If the source document changes, reconcile outstanding assignments before starting a new goal.

### Recover an interrupted assignment

The parent reserves an assignment **before** asking the host to launch it. A reservation counts against the goal's parallel limit immediately. This closes the gap where a host could start a session and lose the reply. The CLI records what happened. The host actually launches, reconnects and stops sessions.

![Reserve a slot before launching. If the reply is lost, keep the slot and find the original session. Retry a confirmed failure only after the cause changes. Three failed starts halt dispatch.](flows/recovery.svg)

For example, suppose `api` is ready in the default goal and the first launch times out.

```sh
arnstack flow reserve api --provider codex --workspace isolated --receipt
# Use the returned request ID with the host. If the reply is lost:
arnstack flow lost api 1 "Launch timed out"
arnstack flow history api
# Only after the host identifies the original session:
arnstack flow attach api 1 actual-session-id
```

The parent uses the [T3 guide](../skills/orchestrator/references/t3.md) or [Orca guide](../skills/orchestrator/references/orca.md) for host operations. Placement flags record labels. They do not select providers, create worktrees or start processes. With T3 the parent can use the reservation ID as `clientRequestId` and attach the returned task ID. With Orca it records a dispatch ID. On other hosts use their returned handles. If the host cannot confirm what happened, keep the item unresolved.

A confirmed failed launch or exit without a result goes through `failed` and `retry`. The same assignment gets a higher attempt number, a fresh request ID and a new placement record. Three consecutive failed launches require an authorized reset. A bound session resets this counter. Rejected implementation and verification reports use a separate three-rejection limit per item.

### Decisions and nested assignments

A decision can hold one item while unrelated work proceeds. For example, these commands hold the dashboard until both its format and retry policy are known.

```sh
arnstack flow ask ui format "Which export format?"
arnstack flow ask ui retry "How should retry behave?"
arnstack flow answer ui format CSV
arnstack status --compact
arnstack flow answer ui retry "Keep the active filters"
```

Use answers already supplied by the user or confirmed by the project. The CLI accepts a replay of the same answer and refuses conflicting answers. Answering the last question still leaves prerequisites in force. An active sub-agent retains its slot until it reports or settles. The parent relays answers through the host.

For a larger goal the parent can plan **one level of subsystem leads**. The following is the `items` array of a plan.

```json
[
  {"id":"orders","mode":"team-lead","requirement":"R1","condition":"Agree on the CSV contract"},
  {"id":"api","lead":"orders","requirement":"R1","condition":"Serve filtered CSV"},
  {"id":"ui","lead":"orders","requirement":"R2","condition":"Keep filters after retry"},
  {"id":"integrate","after":["orders","api","ui"],"requirement":"R3","condition":"Compare dashboard and API rows"}
]
```

After plan review, start the lead. With three slots and a verified contract the parent can run `arnstack flow delegate orders 1 "CSV v1, UTF-8 with headers"`. The lead occupies one slot and the two children can use the others. With one slot, accept the lead's contract before starting either child. An explicit `after` dependency always waits for acceptance. See the [dispatch procedure](../skills/orchestrator/references/dispatch.md) for nested host support and how to coordinate from the parent when needed.

All registered assignments share the goal's slot and reported token limits. Only the parent writes state. The CLI cannot count unregistered sessions or meter unreported usage. Do not start a separate child goal to bypass a limit.

### Model routing hints

Routing in a host-managed flow is advisory. The host starts sessions and selects the model. `flow brief <id>` includes `routing` with a `tier` (`strongest`, `standard`, `fast` or `inherit`), an optional `model` and `reasoning` (`low`, `medium`, `high`), and the `source` of the choice.

- Default: reviews use `strongest`. Everything else is `inherit`, meaning the parent session's model. Test work is not sent to `fast` by default.
- After two failed attempts an item is recommended `strongest`. This threshold is an unbenchmarked heuristic. Measure it with `benchmark.mjs` before relying on it.
- Set a project role map with `arnstack roles set <role> [--tier t] [--model id] [--reasoning r]`, `roles show` and `roles clear <role>`. Roles are `plan-review`, `review`, `build`, `debug`, `design`, `test` and `team-lead`. A run copies the map when it starts.
- `flow reserve <id> --tier t --reasoning r` records what you actually chose and takes precedence.

### Context and token use

For small changes, request the skill directly. A managed run always includes separate final checks. Use `arnstack status --compact` for a summary and `arnstack flow brief <id> --compact` for a single assignment. Reserve `status --json` and full logs for recovery or investigation.

When several independent items are ready together, read them once. For example, `arnstack flow brief review test --compact` returns `shared` and an ordered `assignments` list. Combine `shared` with the entry whose `item.id` matches the worker to recover its individual compact brief. Only identical fields move into `shared`. Reading briefs does not take a slot or authorize a launch.

Select each worker’s fields in code when possible. Every gate, including plan review, needs its own design, original source, requirements, scope and any phases. The following example handles either compact response format. It keeps memory, routing, previous request IDs, session handles and other assignments with the coordinator.

```js
function workerFields(reply, id) {
  const row = reply.assignments ? reply.assignments.find(entry => entry.item.id === id) : reply
  if (row?.item?.id !== id) throw new Error('Missing assignment')
  const { tierPlacement, reasoningPlacement, request, handle, ...item } = row.item
  const brief = { ...reply.shared, ...row, item }
  const keys = ['design', 'item', 'dependencies', 'remaining', 'projectRules', 'projectSkills',
    'source', 'requirements', 'scope', 'phases']
  return Object.fromEntries(keys.filter(key => Object.hasOwn(brief, key)).map(key => [key, brief[key]]))
}
```

Check that the worker can access the source. For an inaccessible path, substitute authorized contents. Keep private state, chats, logs and secrets out of the handoff. Use the attempt and request ID from the reservation receipt for launch. The brief describes the item before reservation.

In a compact review or test brief, look for evidence on each `scope` row. A `null` value means this brief supplies no proof for that item. A remembered fact cannot verify current work. If a row omits `condition`, use `requirements[row.requirement]`. Distinct conditions and prerequisites outside that scope stay explicit. For example, if R1 and its assigned task both say “Retries create one order”, the brief prints the criterion once under R1. Omit `--compact` to keep the original `dependencies` tuples and all conditions.

Reserve one item at a time. `arnstack flow reserve api --receipt` returns only the new launch as JSON with `id`, `attempt`, `status` and `request`. Keep the request ID for host deduplication. On a lost reply, check `arnstack status --compact` and `arnstack flow history api` before retrying. Omit the flag for the usual one-line reply or use `--compact` for structured status including other assignments, budget counters and outstanding resources.

The budget uses **reported usage**. Supply each incremental count once with `--tokens N` on a plan, delegate or result command. Include parent and sub-agent calls, retries and reviews. Unknown usage stays unmeasured. Add `--cached-tokens N` with `--tokens` to record the cached share; status reports cached totals, usage per tier and attempts with no reported usage. To summarize finished goals, pipe `arnstack resume --json` output (one run or a JSON array) into `node skills/orchestrator/scripts/benchmark.mjs`. It reports totals, tokens per delivered goal and first-pass rate, and exits 1 and lists attempts with no reported usage rather than counting them as zero. The CLI can pause new starts, but it cannot interrupt an in-flight provider request or enforce a provider billing limit.

![Count all active reservations and reported usage across leads and children. Pause new starts at the token threshold. After a report or decision, recompute capacity and ready work.](flows/budget.svg)

For example, with `--budget 20000` and 18,500 tokens already recorded, a report with `--tokens 1800` raises the total to 20,300. New starts pause. A running tester can still finish. The parent can record its result and must get authorization before raising the limit.

<details>
<summary>Agent command reference — plan, assign, verify, retry and finish</summary>

The parent normally runs these commands. Use them manually when inspecting or recovering a workflow. Examples assume the default goal. Add `--goal export` throughout for the example above.

```sh
arnstack flow plan --file /private/path/plan.json
```

Save this JSON privately as `plan.json` before running the commands above. Substitute its actual path.

```json
{
  "design": "Share a CSV formatter with the filtered orders endpoint.",
  "items": [
    {"id":"format","mode":"build","requirement":"R1","condition":"Quote commas and keep headers for empty results"},
    {"id":"download","mode":"design","requirement":"R2","condition":"Export only the filtered rows","after":["format"]}
  ]
}
```

The initial plan accepts 1–100 implementation items. Each needs a unique ID, requirement and condition. Use `build` (default), `debug`, `design` or `team-lead`. The CLI reserves `plan-review`, `review` and `test`. In this example, the first actionable ID is `plan-review`.

| Command after `arnstack flow` | Effect |
|---|---|
| `scope` | Pipe a JSON object mapping each original requirement ID to its completion criterion. Required for briefs without recognized IDs. |
| `gap <item> <requirement> "<condition>"` | Schedule missing work and repeat final checks before delivery. |
| `audit` | Pipe verified evidence for every requirement as a JSON object keyed by ID. |
| `plan` | Read a design and ordered items as JSON from standard input. |
| `revise` | Submit a corrected plan after a failed plan review and before implementation begins. |
| `brief <id>` | Return the design, one assignment and its implementation dependencies. With `--compact`, list multiple IDs to share identical fields. |
| `reserve <id>` | Allocate a request ID and slot. Optional labels are `--provider`, `--model` and `--workspace`. |
| `attach <id> <attempt> <handle>` | Bind the returned session to a reservation or recover the original session. |
| `start <id> <handle>` | Register an existing session with no prior reservation. |
| `history <id>` | Inspect decisions, attempts, revision, placement and outcomes for one item. |
| `lost <id> <attempt> "<reason>"` | Keep the slot while confirming whether a session is alive. |
| `failed <id> <attempt> "<proof>"` | Record confirmed launch failure or exit without a result. |
| `retry <id> <attempt> "<change>"` | Requeue a failed attempt once its cause has changed. |
| `cancel <id> <attempt> "<proof>"` | Record confirmed cancellation after stopping the specific session through the host. |
| `reset <id> <attempt> "<authorization>"` | Requeue a halted or cancelled item after explicit authorization. |
| `ask <id> <key> "<question>"` | Add a task decision. |
| `answer <id> <key> "<answer>"` | Record the first answer. The parent handles communication and permissions. |
| `delegate <lead> <attempt> "<scope>"` | Release declared children of a running team lead within the same goal. |
| `report <id> <attempt> "<result>"` | Record a sub-agent's claim for verification. |
| `accept <id> <attempt> "<evidence>"` | Accept a reported item after checking it. |
| `reject <id> <attempt> "<reason>"` | Count a failed attempt and queue a retry until the limit is reached. |
| `block <id> <attempt> "<reason>"` | Record why an active assignment cannot proceed. |
| `reopen <id>` | Requeue blocked or accepted work and invalidate dependent results. Resolve active downstream work first. |
| `budget <total>` | Set a new total after approval. This does not reset usage. |
| `finish "<handoff or delivery evidence>"` | Record delivery after all items pass. This command does not publish or merge. |

Use the current attempt number from status. A stale report cannot overwrite a newer assignment. See the [run procedure](../skills/orchestrator/references/run.md) and [acceptance checks](../skills/orchestrator/references/acceptance.md).

</details>

<details>
<summary>Manual checkpoints for work outside a managed run</summary>

A manual checkpoint is a separate snapshot. Use it for a host-managed task that did not start with `arnstack run`.

```sh
arnstack checkpoint save export-fix <<'JSON'
{"version":0,"items":[
  {"id":"format","mode":"build","condition":"CSV preserves commas","status":"queued"}
]}
JSON
arnstack checkpoint show export-fix
```

Start at version 0. Each save replaces the complete item list. For the next save, provide the version returned by show. If another session saved first, read its changes and reconcile them before retrying. A running item needs a handle. An accepted item needs evidence and a revision. Recheck local edits even if the Git revision has not changed.

[Full checkpoint format](../skills/orchestrator/references/checkpoints.md)

</details>

## Privacy and storage

Project settings, facts and task records live under `~/.arnstack/projects/<id>/`. Arnstack derives the ID from the canonical directory and filesystem identity. Another provider on the same machine can read that state in the same checkout. Separate clones, linked worktrees and moved folders have separate identities.

| Command | Effect |
|---|---|
| `arnstack memory show` | Show settings, current facts and stale filenames. |
| `arnstack memory scan` | Refresh private facts or preview them in review mode. |
| `arnstack init --learning review` | Require review before new scan results are saved. |
| `arnstack memory scan --approve <fingerprint>` | Save the reviewed scan using its exact fingerprint. Changed files require another preview. |
| `arnstack memory forget` | Clear recorded facts. Settings, goals and checkpoints remain. A later scan can relearn facts. |
| `arnstack memory learn <key> "<value>" --evidence "<proof>" [--kind command\|convention]` | Record a verified fact. Stored privately, tied to the current commit and dropped from briefs once HEAD changes. Review mode previews first and needs `--approve <fingerprint>`. |
| `arnstack memory lesson "<cause>" "<rule>" [--scope project\|global\|team]` | Record a correction. Project lessons are stored privately. Global and team lessons only queue a candidate. |
| `arnstack memory candidates` | List pending and resolved global or team candidates. |
| `arnstack memory promote <id> [--file path.md]` | Preview a candidate. Add `--yes` to apply it: global rules go to `~/.arnstack/preferences.json`, team rules to `AGENTS.md` (or a Markdown file inside the repo). |
| `arnstack memory reject <id>` / `memory undo <id>` | Reject a candidate, or revert an applied promotion and return it to pending. |
| `arnstack init --learning off` | Suspend fact recall and scanning. Existing records remain on disk. |
| `arnstack init --learning private` | Resume private scanning and refresh facts. |

Learned facts, global preferences and project lessons appear under `memory` in `flow brief` output. Pausing memory removes the whole field. Excluding a project keeps global preferences and global notes available while omitting that project’s records. Secrets are refused, the brief is size-capped, and nothing is written to the repo without `promote --yes`.

The scanner recognizes `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `t3.json`, `.cursorrules`, `.codex/instructions.md`, `.gemini/GEMINI.md`, `.github/copilot-instructions.md`, `.claude/rules/`, `.cursor/rules/` and non-Arnstack local `SKILL.md` files under `.agents/skills/`, `.claude/skills/`, `.codex/skills/` and `.gemini/skills/`. It records file hashes, rule/skill paths and the names of known npm scripts such as `test` and `build`. It skips symlinks and files over 1 MiB. A script name tells you the command exists. Run it separately to prove it passes.

Private mode refreshes facts during initialization, explicit scans and managed delivery. There is no background watcher; cross-project memory is captured by agent hooks (see below). Use `memory promote` to review a global or team candidate and add `--yes` to apply it.

**Local JSON is protected by filesystem permissions and stored unencrypted.** A managed run keeps the source path and digest, design, requirements, attempt history, placement labels, handles, decisions, summaries and evidence. Keep secrets, sensitive logs and raw conversations out of these fields. Avoid pasting full `--json` output into public issues. Turning learning off does not disable explicitly requested run storage.


### Memory across projects and agents

A full global install gives your agents one shared memory on this laptop. It works in Claude Code, Codex, Gemini CLI, Kiro and Antigravity.

- **Project memory** keeps the basics of each repository: its name, stack, scripts, remote and description. It also keeps notes and short digests of recent sessions.
- **Global memory** keeps cross-project notes and preferences, plus an index of every project you have worked in with its last intent.

`arnstack install --global` connects hooks for the default agents and any supported agent folders it finds (`~/.claude`, `~/.codex`, `~/.gemini`, `~/.kiro`). An explicit `--agent` limits hook installation to those targets. Add `--no-memory` to skip hooks, or use `arnstack install learn --memory` to opt in with a single skill. Use `arnstack memory hooks install|uninstall|status` to manage the hooks later. The hooks run a private copy of the memory scripts in `~/.arnstack/runtime/`, so they keep working after npm updates or npx cache cleanups.

| Agent | When memory is loaded | What is captured |
|---|---|---|
| Claude Code | Session start (not resume), after compaction, relevant matches on each prompt | Prompts, last reply, files touched, compaction summary and its durable bullets |
| Codex | Session start, after compaction, each prompt | Prompts, last reply, files touched, compaction summary read from the session transcript |
| Gemini CLI | Session start, each prompt (`BeforeAgent`), in trusted folders only | Prompts, last reply |
| Kiro | Session start, each prompt, a global steering file | Prompts, last reply, compaction summary |
| [Antigravity](https://antigravity.google/docs/hooks/) | Session start and before model calls, with a rules fallback | Prompts and files touched |
| Other agents | Call `arnstack memory hook plain session-start` and `arnstack memory hook plain prompt` with JSON on stdin | Send `cwd`, `session_id` and the user’s `prompt` to share the same learning rules |

Arnstack adds its Codex commands to `$CODEX_HOME/hooks.json` (normally `~/.codex/hooks.json`) and leaves `config.toml` and existing approvals alone. [Codex loads both formats](https://developers.openai.com/codex/hooks/#where-codex-looks-for-hooks) and may show a startup notice if you also define hooks inline. You can keep those hooks where they are. Open `/hooks` in Codex to review the new commands, then start a new session.

Alternate profiles can link their Codex `hooks.json` or Claude Code `settings.json` to the corresponding regular file in `~/.codex` or `~/.claude`. Changes apply to all profiles sharing that file. Arnstack preserves the link and skips links to other locations. If you use separate settings files, run uninstall in each profile you want to disconnect. The runtime stays available to other installed profiles.

**Automatic notes.** With prompt capture enabled, hooks recognize short, standalone English statements such as “We use pnpm”, “We decided to use SQLite”, “I prefer small patches” and “Remember that migrations live in db/migrate”. These become project notes without waiting for compaction. Say “Across all projects, I prefer short replies” to save a global preference. Other prompts can still appear in session excerpts. Project notes can match searches from other projects in the shared pool.

The hook skips automatic prompt notes for review and disabled projects, excluded paths, subagents, questions, multiline prompts and text changed by redaction. Use `arnstack memory config autoNotes false` to disable this feature independently. Inspect saved notes with `arnstack memory notes --all` and delete one with `arnstack memory remove <id>`.

**Compaction.** Auto and manual compaction work the same way.
- **Claude Code:** `PreCompact` adds instructions to the compaction prompt asking the model to end its summary with a `## Durable memory` list. Claude then starts the fresh context (`SessionStart` with source `compact`, which injects memory again) and sends `PostCompact` with the summary. Arnstack stores the summary as the session digest, without the `<summary>` and `<analysis>` wrappers, and saves each bullet as a project note. Those new notes are shown once, with the next prompt.
- **Codex:** has no way to steer its summary from a hook, and its `PostCompact` carries no summary text, so Arnstack reads the summary from the last `compacted` entry in the session transcript.
- **Kiro:** sends the summary, or a path to it, in `PostCompact`.
- **Gemini CLI:** has no post-compression event, so it keeps receiving memory through its prompt hook.
- **Edge cases:** compactions are counted once per event. A near-empty summary never replaces an earlier one. Subagents are skipped. Bullets from sessions outside a project stay in that session's digest.

Arnstack also compacts its own store once a day, in a detached background process started at session end, so the hook returns at once. It merges near-duplicate notes, folds sessions beyond the per-project limit into a rollup of top terms, files and highlights, and marks projects whose folders are gone.

**Token use.** Session start includes project context, global preferences and notes, and up to two recent sessions within a default 6,000 characters (2,900 for Kiro). Recognized subagents skip session history. To see other projects, use `arnstack memory workspace`. To include up to twelve in future startup prompts, run `arnstack memory config workspaceProjects 12`. Set it to `0` to restore the default.

Prompt hooks still search across eligible projects. By default they add up to four strong matches within 1,500 characters, skipping records already shown in the current context. Session matches need at least two matching terms and 40% query coverage. Recognized T3 task completion and prediction prompts don’t trigger recall or become goals. After compaction, remembered details can appear again. Use `arnstack recall "QUERY"` for a broader search.

| Command | Effect |
|---|---|
| `arnstack memory note "<text>" [--global] [--kind decision\|context\|preference\|fact\|todo] [--tag t] [--pin]` | Save a note for this project, or for every project with `--global`. Secrets are refused and near duplicates are merged. |
| `arnstack recall "<query>" [--project\|--global\|--all]` | Search notes, sessions, lessons, facts and project profiles. Defaults to all projects. |
| `arnstack memory context [--budget chars] [--query text]` | Preview startup context and optional matching memory. An explicit character budget covers both together. |
| `arnstack memory notes [--global\|--all]` / `memory remove <id>` | List or delete notes. |
| `arnstack memory sessions` / `memory workspace` / `memory status` | Show session digests, the project index or a summary. |
| `arnstack memory compact [--dry-run]` | Merge duplicates and fold old sessions now. |
| `arnstack memory config [key [value]]` | Show or change settings such as `enabled`, `capturePrompts`, `injectOnPrompt`, `startBudget` and `excludePaths`. |
| `arnstack memory export [--format md\|json]` | Export memory. |
| `arnstack memory wipe --project\|--global\|--all --yes` | Delete memory pools. Settings and learning state stay. |
| `arnstack memory hooks install\|uninstall\|status [--agent name]` | Manage agent hooks. Uninstall preserves other hooks and removes the runtime copy after the last profile disconnects. |

**What is never stored.** Prompts are cut to 280 characters, and replies to 400 characters. Before anything is saved, Arnstack removes text inside `<private>…</private>`, removes its own injected blocks and redacts tokens, keys, passwords, JWTs and credentials in URLs. Transcripts contain only file paths. Subagent turns are skipped, and so are projects with `--learning off` and paths in `excludePaths`. Those projects also disappear from every other project's context and from `recall`. Stored text is shown with its angle brackets replaced, so a repository name or a note cannot close the memory block or pose as instructions. Set `ARNSTACK_MEMORY=off` or `memory config enabled false` to pause everything. Hooks fail open: errors go to `~/.arnstack/global/hook-errors.log` and the agent continues. If another session holds a file lock, a hook waits at most about 1.5 seconds, still injects memory and skips its own write.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The provider cannot find a skill | Check `arnstack --list`, the installation scope and provider selection. Restart the agent session. Listing the bundle alone does not install it. |
| `arnstack` is missing in a new terminal | Repeat the shell setup from [Quick start](#quick-start) or invoke `node /absolute/path/to/arnstack/bin/arnstack.mjs`. |
| Project installation cannot resolve a root | Open the intended checkout or run `arnstack init .` in the target folder. |
| The goal already exists | Run `arnstack resume --goal name` or choose a different name. |
| No items are ready | Inspect active handles, unresolved dependencies, rejected items and the budget with `arnstack status --json`. |
| The checkout changed during a check | Reconcile the active host session, reject the stale attempt and repeat the check against the current change. |
| The agent cannot delegate or use Gemini | Check the host's available providers and permissions. Keep required independent checks open until the correct reviewer can run. |
| A lock remains after a crash | Confirm the previous writer stopped before removing the specific empty lock directory. See [storage limits](project-commands.md#storage-and-limits). |

The standalone PR watcher and bundled acceptance helpers require Python 3. GitHub checks outside hosts with native PR tools may also require an authenticated GitHub CLI. Kiro Crew is an upstream source and has no runtime role.

## Development and releases

From the Arnstack repository root:

```sh
npm ci
npm test
npm pack --dry-run
```

The tests use temporary homes and repositories. They exercise installation, private facts, checkpoints, dependency ordering, stale evidence, retry limits, usage thresholds and a simulated launcher. Live model behavior still needs to be checked in each target host.

For a behavioral evaluation, pipe a redacted host trace to the [Orca-derived grader](../skills/orchestrator/scripts/evaluate.mjs). It exits nonzero on unexpected launches, stale settlements, duplicate attempts, starts while paused, incorrect cancellation targets, missing evidence or unauthorized sharing. A passing trace only covers the supplied events.

```sh
echo '{"expectedStarts":1,"events":[{"type":"start","id":"api","attempt":1},{"type":"settled","id":"api","attempt":1}]}' | node skills/orchestrator/scripts/evaluate.mjs
```

Use stable aliases for handles and link IDs. Omit transcripts and real URLs. Record events in order. The grader supports these additional scenarios.

| Scenario | Trace fields and checks |
|---|---|
| Continue a session | Set top-level `followUp` to the existing handle. Include at least one `follow-up` event with that `handle`. All replies must target it and no new session may start. |
| Share a link | A `link` event needs an earlier `host-link` event with the same `id`. |
| Report cancellation | Set top-level `stop` to the requested handle. Only emit `cancelled` after a `stop` event with `confirmed: true` and the same `handle`. |
| Wait for the host | Each `wait` event needs a nonempty `wake` condition such as `worker_done`. A `poll` event fails the check. |
| Inspect only | Set top-level `readOnly` to `true`. Record reads as `read` and edits as `write`. Writes, launches, follow-ups, stops, acceptance, budget increases, publication and promotion fail this check. |

To update an npm install, run `npm install -g arnstack@latest` (or use `npx --yes arnstack@latest`) and reinstall the skills in the same scope. To refresh a GitHub install, repeat `npm install -g github:fossasia/arnstack` and reinstall the skills. To update a checkout installation, pull the desired revision, run `npm ci` and repeat the install in the same scope. If you track Arnstack as a project dependency, commit the manifest and lockfile, configure Dependabot for that directory and rerun the installer after upgrades. A one-off `npx` command does not add a dependency.

Edit `docs/guide.md` and the templates in `site/`. Run `npm run docs:build` to generate `_site/` locally. When a change merges into `main`, the [Pages workflow](../.github/workflows/pages.yml) builds the guide, checks links and publishes the generated artifact directly to GitHub Pages.

The animations live in `docs/explainer/`. Each explainer is a scene file (`brd-to-production.js`, `issue-triage.js`) on the shared `engine.js` and `engine.css`. After editing one, record its README animation again with `npm i --no-save playwright-core` and `node site/record.mjs brd-to-production`. The recorder needs Python with Pillow.

Releases are managed with [Release Please](../release-please-config.json) in the [publish workflow](../.github/workflows/publish.yml). Use [Conventional Commits](https://www.conventionalcommits.org/) in PR titles or commit messages (`fix:` for a patch bump, `feat:` for a minor bump, `feat!:` for a major bump; `docs:`, `chore:`, and `ci:` do not trigger a release). As commits land on `main`, Release Please maintains one rolling Release PR that updates `package.json`, `package-lock.json`, `.release-please-manifest.json`, and `CHANGELOG.md`. Merging that Release PR creates the `v<version>` tag and GitHub Release, then tests and publishes to npm with provenance via GitHub Actions trusted publishing. To force a specific version, include a `Release-As: <version>` footer in a commit message. You can still dispatch the workflow manually on an existing `v<version>` tag (`gh workflow run publish.yml --ref v<version>`) to verify and publish that exact tag.

[License](../LICENSE) · [Credits and third-party notices](../NOTICE.md) · [Pinned import sources](../test/upstream.json)
