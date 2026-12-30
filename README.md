# Arnstack

34 skills for planning, building, reviewing and shipping software with coding agents. Works with T3 Code, Codex, Claude Code and Antigravity.

[Try a review](https://fossasia.github.io/arnstack/#try) · [Arnstack](https://fossasia.github.io/arnstack/) · [Quick start](https://fossasia.github.io/arnstack/quick-start/) · [Workflow diagrams](https://fossasia.github.io/arnstack/workflows/) · [CLI reference](https://fossasia.github.io/arnstack/commands/)

[![Animated diagram: a BRD is planned in phases and checked by a fresh reviewer. Sub-agents build, the orchestrator verifies each report, fresh sessions review and test, and each phase ships as one pull request.](docs/explainer/brd-to-production.gif)](https://fossasia.github.io/arnstack/explainers/brd-to-production.html)

[Try a sample code review](https://fossasia.github.io/arnstack/ai-code-review/) · [Use with ChatGPT](https://fossasia.github.io/arnstack/skills/#use-arnstack-with-chatgpt) · [Agent Skills index](https://fossasia.github.io/arnstack/.well-known/agent-skills/index.json) · [Plain-text guide](https://fossasia.github.io/arnstack/llms.txt)

## Try a review on your last commit

Pick a Git repo with a recent code change that you can share with your coding agent. From its root, with Node.js 22.20+ and npm, run this command and confirm the project path.

```sh
npx --yes arnstack@latest install --project --skill review --prefix arnstack-
```

This adds one skill, provider links and a lockfile to the project. Check `git status --short` before committing. It installs no global memory hooks. Your agent’s usual data policies still apply. [Privacy guide](https://fossasia.github.io/arnstack/privacy/)

Restart your agent in that repo. Paste this in Codex, or use `/arnstack-review` in Claude Code.

```text
$arnstack-review Review the latest commit. Trace one changed behavior to a caller or test. Cite file and line, explain what could break and suggest one check I can run. If you find no defect, say so. Report only. Don’t edit files or post comments.
```

Open the cited line and try the suggested check. For example, if pagination changed, does page two still send the filters from page one?

[What did it catch or miss?](https://github.com/fossasia/arnstack/issues/new?template=first-run.yml) A sentence is enough. If you’d use it again, you can [star Arnstack on GitHub](https://github.com/fossasia/arnstack).

## Install

With Node.js 22.20+, npm and Git, you can add **one skill** to your existing setup without connecting memory or installing the CLI globally.

```sh
npx --yes arnstack@latest install review --agent codex --prefix arnstack-
```

Restart Codex and try `$arnstack-review Check my last commit.` The prefix keeps your existing `review` available. Use `--project` to limit the install to one repository. For Claude Code use `--agent claude` and invoke `/arnstack-review`.

For **all skills and shared memory** across current and future projects, run these commands once.

```sh
npm install -g arnstack
arnstack install --global
```

Restart your agent session and try `$debug Fix issue #42 and add a regression test.` You can now switch repositories without reinstalling. Settings and progress are tracked per project. Global memory can recall notes across projects.

| Scope | What to run |
|---|---|
| Browse skills and agent targets | `arnstack --list` and `arnstack --list-agents` |
| Selected skills without memory hooks | `arnstack install debug test verify` |
| All skills without memory hooks | `arnstack install --global --no-memory` |
| Keep both copies when names collide | `arnstack install --on-conflict rename` |
| Different settings for one repo | `arnstack init --effort economy` inside that repo |
| Only selected projects | Skip the global skills install. Run `arnstack setup` in each chosen repo. |
| One project without a global CLI | `npx --yes arnstack setup` |
| Update global CLI and skills | Run `npm install -g arnstack@latest`, then repeat your original skills command with the same agents, scope, skills, prefix and memory options. |

The global CLI checks npm once a day. When it finds a newer version, it asks `Update the global CLI now? [y/N]` on each interactive run. Type `y` to update and run your command with the new version. Press Enter to continue with the current version and be asked again next time.

Use `arnstack --version` to check the installed version. Set `NO_UPDATE_NOTIFIER=1` to skip update checks. CI, memory hooks and commands with redirected stderr skip them automatically.

[Using multiple projects and updating skills](https://fossasia.github.io/arnstack/quick-start/#use-multiple-projects)

### Memory across projects and agents

The full global install connects one private memory pool to Claude Code, Codex, Gemini CLI, Kiro and Antigravity. When selecting individual skills, add `--memory` to opt in. Codex users can keep existing hooks and approvals in `config.toml`. Open `/hooks` in Codex to review the new commands.

```sh
arnstack memory note "Payments use Stripe Checkout" --kind decision   # this project
arnstack memory note "Prefer small focused PRs" --global               # every project
arnstack recall "stripe webhook"                                        # search everything
arnstack memory hooks status                                            # which agents are connected
```

Memory is stored in `~/.arnstack`. Recalled context goes to your agent. Keep secrets out of notes. Opt out with `--no-memory`, `ARNSTACK_MEMORY=off` or `arnstack memory hooks uninstall`. [Details](https://fossasia.github.io/arnstack/privacy/#memory-across-projects-and-agents)

## Skills

| Skill | What it does |
|---|---|
| [plan](skills/plan/SKILL.md) | Walk through a feature and draft an epic with linked tasks. |
| [orchestrator](skills/orchestrator/SKILL.md) | Run unattended through planning, implementation, verification and local delivery. Publish only when authorized. |
| [build](skills/build/SKILL.md) | Implement a scoped change using repository conventions. |
| [debug](skills/debug/SKILL.md) | Reproduce a failure and test a root-cause hypothesis. |
| [design](skills/design/SKILL.md) | Work through interface states, accessibility and first-use usability. |
| [test](skills/test/SKILL.md) | Exercise behavior independently or write regression tests when assigned. |
| [review](skills/review/SKILL.md) | Check assumptions, plans and diffs for concrete defects. |
| [verify](skills/verify/SKILL.md) | Match completion claims to fresh evidence. |
| [file-pr](skills/file-pr/SKILL.md) | Check the branch, run CodeRabbit when free quota is confirmed and open a concise PR. |
| [babysit-pr](skills/babysit-pr/SKILL.md) | Watch continuous integration (CI) and review feedback until handoff. |
| [full-stop](skills/full-stop/SKILL.md) | Prepare a reviewed PR for a human merge. |
| [full-send](skills/full-send/SKILL.md) | Carry an explicitly authorized change through merge. |
| [work-later](skills/work-later/SKILL.md) | Prepare a fork-only PR. |
| [modernise](skills/modernise/SKILL.md) | Reassess an older PR and update its branch when appropriate. |
| [agy-loop](skills/agy-loop/SKILL.md) | Get Gemini feedback, fix confirmed issues and recheck. |
| [leaving-pr-comments](skills/leaving-pr-comments/SKILL.md) | Write clear, evidence-based GitHub comments. |
| [reconcile-epic](skills/reconcile-epic/SKILL.md) | Reconcile linked issues, merged work, open PRs and outstanding decisions. |
| [learn](skills/learn/SKILL.md) | Inspect or refresh private project facts and investigate corrections. |
| [handoff](skills/handoff/SKILL.md) | Prepare a compact transfer document for the next session. |
| [takeover](skills/takeover/SKILL.md) | Continue a branch, PR or previous agent's work. |
| [improve](skills/improve/SKILL.md) | Audit a codebase and prioritize changes without editing its source. |
| [in-your-own-words](skills/in-your-own-words/SKILL.md) | Check that the agent understands your goal before acting. |
| [teach](skills/teach/SKILL.md) | Learn a codebase through architecture and real execution paths. |
| [teach-coursework](skills/teach-coursework/SKILL.md) | Study a subject or work through an assignment from first principles. |
| [agent-history](skills/agent-history/SKILL.md) | Check whether each agent profile keeps six months of session history and preview fixes. |
| [compute-audit](skills/compute-audit/SKILL.md) | Trace CPU and memory pressure in agent workflows and measure resource savings. |
| [tool-latency](skills/tool-latency/SKILL.md) | Measure how much tool calls delay an agent, accounting for overlapping work. |
| [agent-evals](skills/agent-evals/SKILL.md) | Reproduce recurring agent failures in sanitized fixtures and compare fixes. |
| [runtime-performance](skills/runtime-performance/SKILL.md) | Profile a user action and verify speedups under normal and adverse conditions. |
| [app-costs](skills/app-costs/SKILL.md) | Trace application spending and latency to requests, queries and background jobs. |
| [ci-performance](skills/ci-performance/SKILL.md) | Compare CI wall time, runner usage and estimated 30-day savings. |
| [slop-audit](skills/slop-audit/SKILL.md) | Check every source and test file for redundant code and challenge each finding without editing. |
| [triage-backlog](skills/triage-backlog/SKILL.md) | Review open issues and PRs and present a proposed closure list for approval. |
| [test-audit](skills/test-audit/SKILL.md) | Identify flaky or redundant tests while protecting tests that caught regressions. |

## Agents

| Role | What it does |
|---|---|
| Direct session | Handles a focused task without delegation. |
| Orchestrator | Plans the work in phases, assigns it, verifies results and keeps the epic and phase issues current. |
| Team lead | Handles small tasks and coordinates a subsystem. |
| Implementation sub-agent | Builds, debugs or designs one assigned change. |
| Review sub-agent | Independently checks the plan or diff and reports findings. |
| Test sub-agent | Exercises the integrated result and reports evidence. |

## Run a backlog from the terminal

Use [Arnstack Queue](docs/queue.md) to assign YAML or JSON tasks to Codex and Claude Code. Each attempt gets a private Git worktree, regression tests and a fresh reviewer. Dependencies start only after their prerequisites pass. Results stay in local branches for inspection. Existing `run` and `flow` workflows still use your host.

From this checkout with Node.js 22.20+, Git and a POSIX shell, run `npm ci --ignore-scripts` and `node docs/queue-demo.mjs` for an offline [pagination example](docs/queue/pagination.yaml). It uses scripted provider responses and real Git and Node tests. For live work, review the provider access and every test command before approval. Tests execute generated code with your OS permissions. Isolate untrusted projects in a disposable environment.

## Connect repositories

[Arnstack Connect](docs/connect.md) shares contracts, examples and dependency information through a local catalog or a [self-hosted registry](docs/connect-deploy/README.md). From the checkout after `npm ci`, run `node docs/connect-bank.mjs` to see three banking teams sync service metadata, check permissions, trace consumers, consult a team agent and roll back a client migration. The demo runs on loopback with disposable data. Run `node docs/connect-org.mjs` to index production and dev branches of four repositories side by side and check a promotion with `org drift`. For long-lived forks, [upstream sync](docs/connect-upstream.md) ports upstream commits with Git and hands an agent only the conflicting hunks.

## Workflows

[![Animated diagram: one small bug stays in one session. Several issues go to the orchestrator, which groups them, has the plan checked, gives each group a helper, verifies the evidence and asks fresh sessions to review and test before a pull request.](docs/explainer/issue-triage.gif)](https://fossasia.github.io/arnstack/explainers/issue-triage.html)

Click an animation to step through it on the docs site.

| Goal | Ask your agent |
|---|---|
| [Fix an issue](https://fossasia.github.io/arnstack/workflows/#fix-an-issue-and-open-a-pr) | `$debug Fix #42, verify it and use $file-pr.` |
| [Group issues](https://fossasia.github.io/arnstack/workflows/#triage-several-issues-with-a-team-lead) | `$orchestrator Use team-lead mode for #42, #43 and #57.` |
| [Build a feature](https://fossasia.github.io/arnstack/workflows/#build-a-feature-from-a-brd) | `$orchestrator Implement BRD.md with two slots. Keep it local.` |
| [Ship a BRD in phases](https://fossasia.github.io/arnstack/workflows/#ship-a-large-brd-phase-by-phase) | `$orchestrator Implement BRD.md in phases. Track it on GitHub and use $full-stop per phase.` |
| [Review a PR](https://fossasia.github.io/arnstack/workflows/#review-a-pr-and-handle-a-failed-check) | `$review Check PR #88 against #42. Report only.` |
| [Resume an epic](https://fossasia.github.io/arnstack/workflows/#resume-a-half-finished-epic) | `$reconcile-epic Check #100 and list blockers.` |
| [Prepare or merge](https://fossasia.github.io/arnstack/workflows/#choose-how-far-to-take-a-change) | `$full-stop` leaves the PR open. `$full-send` authorizes merging. |
| [Switch sessions](https://fossasia.github.io/arnstack/workflows/#switch-sessions-or-providers) | `$handoff Summarize this session for the next agent.` |

## Run inputs

Arnstack discovers a root `orca.yaml` as project guidance. Discovery records its path and checksum and never runs commands from it.

To check readiness before starting a goal, pass a trusted executable explicitly.

```sh
arnstack run BRD.md --precheck "./scripts/check environment"
arnstack flow plan --file "plans/order flow.json"
```

Arnstack resolves the executable path from your current directory and runs it at the project root without shell expansion or arguments. Output goes to stderr. A nonzero exit, launch failure or 60-second timeout skips the run before Arnstack initializes the project or saves a brief. The executable itself runs with your permissions. On Windows it can be an `.exe`, or a `.cmd` or `.bat` file, which Arnstack starts through `cmd.exe` with nothing else on the command line.

`flow plan`, `revise`, `scope` and `audit` accept a regular JSON file up to 4 MiB with `--file`. Omit the flag to pipe the same JSON on stdin. Plans retain their 64,000-character limit.

[Full guide](https://fossasia.github.io/arnstack/) · [npm](https://www.npmjs.com/package/arnstack) · [Releases](https://github.com/fossasia/arnstack/releases) · [Privacy](https://fossasia.github.io/arnstack/privacy/) · [License](LICENSE) · [Credits](NOTICE.md)
