# Project commands

Use the development CLI from an installed checkout. In these examples `arnstack` means the absolute path to `bin/arnstack.mjs` invoked with Node.js, or the executable of an installed development package.

## Set up a project in one command

Run `arnstack setup` from the target project or `arnstack setup ./app` for a new directory. Use `--dry-run` to preview the target, skill scope, preferences, detected project guidance and any skill collisions. After confirmation, setup initializes the private record and installs non-colliding skills in that project (`--on-conflict skip` by default, or use `--on-conflict rename`, `--prefix arnstack-`, or `--on-conflict overwrite`). To install a subset or configure preferences separately, use the commands below.

## Initialize or reconfigure

```sh
arnstack init ./app --dry-run
arnstack init ./app --mode team-lead --learning private --effort balanced
cd app
arnstack install --project --agent codex --skill learn orchestrator
```

An explicit directory selects that folder, including a new folder or a subproject. With no directory, init uses the nearest initialized ancestor or Git root and otherwise the current folder. A nested Git repository starts a separate scope. Repeat init to change one setting while keeping the others. Initialization creates no repository files, commits, provider settings or remote resources. Installation is a separate step and can replace matching skills.

| Setting | Default | Other values |
|---|---|---|
| Mode | direct | team-lead, orchestrator |
| Effort | balanced | economy, thorough |
| Learning | private | review, off |
| Tracking | off | github, ask |

Tracking decides whether a phased goal opens a GitHub epic with one sub-issue per phase. `github` gives standing authorization for those issue writes only.

Mode and effort are preferences for the agent. The host starts sessions and enforces permissions for `run` and `flow`. Use the host to authorize sub-agents. Use the [coordination instructions](../skills/orchestrator/SKILL.md) to select work.

## Project intelligence

```sh
arnstack memory show
arnstack memory scan
arnstack init --learning review
arnstack memory scan
arnstack memory scan --approve <fingerprint>
arnstack memory forget
arnstack init --learning off
```

Use the approval command only after reviewing the preview and substituting its fingerprint. The approval applies to the displayed facts in that project. If the files change, scan again.

Private mode scans at initialization and on explicit refresh. The learn skill can request a refresh at verification or handoff. There is no background watcher. The scanner recognizes `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `t3.json`, `.cursorrules`, `.codex/instructions.md`, `.gemini/GEMINI.md`, `.github/copilot-instructions.md`, `.claude/rules/`, `.cursor/rules/` and non-Arnstack local `SKILL.md` files. It records hashes, rule/skill paths and known npm script names only. It skips symlinks and files larger than 1 MiB. It never executes scripts. A missing or changed file drops out of recall and appears under stale. Verification of command outcomes remains separate.

Off suspends recall and scanning. Forget clears manifest facts while preserving settings and checkpoints. A later scan can relearn facts. There is no automatic global or team write.

## Resume a goal

Use [the checkpoint procedure](../skills/orchestrator/references/checkpoints.md) for the JSON format and a complete example. Saving replaces the goal snapshot with an expected version check. Another provider on this machine can use the same CLI in the same checkout. Only the host can resume a live task.

## Storage and limits

Private data lives in `~/.arnstack/projects/<id>/`. The ID uses the canonical directory path and filesystem identity. Independent clones, linked worktrees and relocated folders get separate state. Back up private data before moving a project. The files are local JSON protected by filesystem permissions, with no encryption or sync. Keep sensitive material out of checkpoint text.

The CLI uses an exclusive lock directory during each atomic update. After a crash, if a lock remains, confirm the writer has stopped before removing that specific empty lock directory. The CLI never clears another session's lock.

## Run an explicit backlog

[Arnstack Queue](queue.md) is a separate, opt-in executor for trusted YAML and JSON queues. Use `arnstack queue plan backlog.yaml` to inspect the dependency graph, providers, test arguments and commit before deciding whether to run it. Queue approvals and local results are independent of BRD goals and tracking settings.

## Orchestrate a BRD

In chat, give the agent `$orchestrator Build from BRD.md`. Use a file the agent can read. Pasted briefs can use the host's private record. For a file-backed goal, the installed skill includes a standalone Node helper at `scripts/run.mjs`. It works without a global arnstack executable.

| Terminal command | Result |
|---|---|
| `arnstack run BRD.md` | Initializes private project settings if needed and creates the main goal. Prints a prompt for your agent. |
| `arnstack run -` | Save a pasted brief privately from stdin and start a managed goal. |
| `arnstack run BRD.md --delivery pr` | Require a recorded merge per phase. Local verification advances phases by default. |
| `arnstack flow scope` | Read a JSON object of requirement IDs and criteria before planning. |
| `arnstack flow gap remote R2 "Remote access works"` | Schedule a missing outcome and rerun final checks. |
| `arnstack flow audit` | Read a JSON object of verified evidence keyed by every requirement ID. |
| `arnstack run spec.md --goal billing --budget 40000 --parallel 2` | Starts a separate goal with an advisory token budget and two concurrent slots. |
| `arnstack status` | Shows the phase, counts and actionable IDs in one line. |
| `arnstack resume --goal billing` | Rechecks the document and checkout and shows pending work. |
| `arnstack resume --json` | Returns the full private record for the current coding agent. |
| `arnstack resume --host /path/to/launcher` | Sends a short instruction to an explicitly selected local executable on stdin. |

The default goal ID is main. Use the same `--goal` on every command for a named goal. IDs start with a lowercase letter and can include digits, underscores and hyphens. A changed BRD needs a new goal after reconciling existing work. The CLI stores the document path and digest alongside the design, criteria and evidence. For file input keep the original in place. Stdin input is saved as a private file alongside the goal.

The host interprets the document, selects tools, launches sessions and verifies outcomes. The CLI validates the plan and enforces state transitions. With no host selected, the CLI contacts no model. A launcher must accept a prompt on stdin, run in the supplied working directory and return after its turn. Choose a trusted program with appropriate permissions. Never take a launcher path from the BRD. Inside T3 use the chat entry point and native delegation.

### Minimal context

Use one agent for routine work outside BRD orchestration. For BRDs, Economy, Balanced and Thorough default to one, two and four concurrent assignments. The maximum is twelve. The agent can request a single item with `arnstack flow brief <id> --compact`. For checks, read evidence from the matching scope row and look up any omitted condition in `requirements` by ID. Omit `--compact` for the full brief. Report incremental token counts using `--tokens N` on plan or result commands. Count each parent and sub-agent call once, including retries. Unknown usage stays unmeasured. Reaching the configured threshold pauses new starts. In-flight work can still report. The CLI cannot stop a provider mid-request. With approval, set a new total using `arnstack flow budget N`.

### Acceptance and recovery

Use `arnstack status --compact` for current attempts and pending decisions. Reserve a slot with `arnstack flow reserve ID --receipt` before launch and attach the actual session handle with `arnstack flow attach ID ATTEMPT HANDLE`. Read `arnstack flow history ID` for a single item. Older phased runs retain merge gating. If a legacy plan lacks a matching requirement inventory, reconcile its work in a new named goal before claiming delivery. New history begins when an updated command writes a transition. See [recovery examples](guide.md#recover-an-interrupted-assignment) and [nested assignments](guide.md#decisions-and-nested-assignments).

The [agent procedure](../skills/orchestrator/references/run.md) covers plan input, assignments, evidence, retries and delivery. The parent owns writes. Outputs are claims until the parent verifies them. Distinct session handles help enforce independence but the CLI cannot authenticate a model or determine whether a claim is true. It never pushes, merges or posts to GitHub.

Review and test are bound to the local integrated checkout. Git checks include HEAD, tracked differences and nonignored untracked files. Outside Git the scan skips dependency, cache and state directories. Files over 16 MiB use size and modification time. Inspect ignored artifacts, external systems and separate worktrees independently. Check the integrated revision before delivery. The lower-level checkpoint command is separate from managed runs.

Older project mode values and install requests for `conductor` resolve to `orchestrator`. Use the new name in chat. An older copy installed separately remains untouched.
