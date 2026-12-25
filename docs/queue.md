# Run a backlog with local coding agents

Use `arnstack queue` to run an explicit YAML or JSON backlog against a Git commit. Each assignment gets a new worktree, a coding session, the regression commands you approve and a fresh review session. The result is a set of local commits for you to inspect. The existing [BRD and host-managed flow](project-commands.md#orchestrate-a-brd) remains available for planning, interactive delegation and phased delivery.

**Trust boundary.** Approving a queue lets coding providers process the code and lets tests run with your operating system permissions. This includes new code written by an agent. For unfamiliar code, use a disposable environment with limited credentials, network access and disk, memory and CPU quotas. Review the checkout, queue, tools on `PATH` and provider data policies first.

## Try the offline demo

Use Node.js 22.20 or later, npm, recent Git and a POSIX environment. From this Arnstack checkout run

```sh
npm ci --ignore-scripts
node docs/queue-demo.mjs
```

The [demo](queue-demo.mjs) creates a temporary repository and home. Two [scripted executables](queue/fixture.mjs) stand in for Codex and Claude Code. They require no accounts or model calls. The CLI, subprocesses, Git worktrees, commits and Node tests are real. Each scripted reviewer checks the incoming patch and test evidence against a known implementation.

The [pagination backlog](queue/pagination.yaml) exercises a diamond-shaped dependency graph.

| Task | Starts after | Builder | Reviewer | Expected result |
| --- | --- | --- | --- | --- |
| `positive` | Start | Codex | Claude Code | Validate positive safe integers. |
| `offset` | `positive` | Claude Code | Codex | Page two at size 20 starts at index 20. |
| `limit` | `positive` | Codex | Claude Code | Default to 20 entries and cap at 100. |
| `paginate` | `offset` and `limit` | Codex | Claude Code | Apply both rules and test the combined feature. |

The middle tasks can run together. The demo checks all four acceptances, calls the integrated function on four rows, verifies that page two contains C and D, and checks that the source checkout stayed clean. The demo then discards its temporary directory. To run the automated workflow and failure cases, use `node --test test/queue-e2e.test.mjs`.

## Run the same backlog with actual agents

Install and sign in to the provider CLIs you select. The example uses `codex` and `claude`. For a single-provider run set both `provider` and `reviewer` to that provider, including any task overrides. Reviews still start in separate processes with fresh sessions.

Check `codex login --help` and `claude auth --help` on your machine. When available, `codex login status` and `claude auth status` report the current sign-in. Use the provider's own login flow if needed. Keep CLI binaries and configuration directories outside the checkout. The queue filters out relative and checkout-local `PATH` entries.

From the Arnstack checkout after `npm ci`, create a small sample repository and inspect the plan.

```sh
arnstack_root="$(pwd)"
queue_file="$arnstack_root/docs/queue/pagination.yaml"
cli="$arnstack_root/bin/arnstack.mjs"
sample="$(mktemp -d)"
git -C "$sample" init -q -b main
printf '# Catalog pagination\n' > "$sample/README.md"
git -C "$sample" add README.md
git -C "$sample" -c user.name=Demo -c user.email=demo@example.invalid commit -qm 'Catalog'
cd "$sample"
node "$cli" queue plan "$queue_file"
node "$cli" queue doctor "$queue_file"
```

`plan` validates the graph and previews the effective assignments, providers, test commands, base and approval fingerprint. `doctor` inspects installed CLI versions and help for the required capabilities. A passing probe does not establish account access, model availability or remaining quota. If a CLI lacks a required option, install a compatible release or choose another supported provider explicitly.

After reviewing the plan, start the run in a terminal and confirm the prompt.

```sh
node "$cli" queue run "$queue_file"
```

This step can consume provider usage or incur charges. For a real project, run the same commands from its Git root and substitute the reviewed queue file. Use `arnstack` in place of `node "$cli"` when this build is installed. Only committed files at the approved HEAD enter the queue. Install any required tooling in the environment first. A fresh worktree has no local dependency cache such as an ignored `node_modules` directory.

For noninteractive execution, supply `--approve` with the exact fingerprint a human reviewed, for example `node "$cli" queue run "$queue_file" --approve "$approval" --json`. Do not automatically approve the output of an untrusted plan. The fingerprint binds the source checkout, HEAD, queue bytes and effective assignments. It detects drift. It cannot authenticate a human or pin the contents of an external executable.

## Queue format

A minimal JSON queue for a project with a Node test suite looks like this.

```json
{
  "version": 1,
  "tests": [["node", "--test"]],
  "tasks": [
    {
      "id": "offset",
      "prompt": "Fix the catalog offset calculation. Add a regression proving that page two at size 20 starts at index 20."
    }
  ]
}
```

Use one regular UTF-8 file up to 256 KiB. Files ending in `.json` must parse as JSON. Use one document without aliases, duplicate keys or custom tags. Unknown fields, cycles, missing dependencies and suspected secrets in prompts or arguments fail validation.

| Queue field | Default | Meaning |
| --- | --- | --- |
| `version` | Required | Integer `1`. |
| `tasks` | Required | 1–100 tasks. |
| `parallel` | `2` | 1–8 simultaneous assignments. One slot covers preparation through review. |
| `timeoutMs` | `600000` | 1,000–3,600,000 milliseconds per provider session or test command. |
| `maxOutputBytes` | `1048576` | 4,096–8,388,608 bytes of combined stdout and stderr per subprocess. |
| `maxWorktreeBytes` | `536870912` | 1,024–536,870,912 bytes of tracked files per snapshot, checked at the base, dependency composition and candidate capture. |
| `retries` | `1` | 0–3 automatic retries after the first attempt. |
| `provider` | `codex` | Builder executable, `codex` or `claude`. |
| `reviewer` | `codex` | Reviewer executable, `codex` or `claude`. |
| `tests` | Required per task or here | An ordered list of argument arrays. |

Each task needs a unique `id` matching `^[a-z][a-z0-9_-]{0,47}$` and a nonempty `prompt` of at most 16,000 characters. Add `after` with a list of prerequisite IDs and `priority` from 0 to 100, default 0. Higher numbers start first among ready tasks. Ties follow file order. Task values for `provider`, `reviewer`, `retries` and `tests` replace the corresponding defaults.

Each test suite contains 1–8 commands and fits in 8,192 JSON characters. A command starts with an absolute path or executable name followed by literal arguments, for example `["node", "--test", "test/catalog.test.mjs"]`. Each command has at most 64 strings of up to 2,048 characters each. There is no shell expansion. An explicitly selected shell, interpreter, package script or test runner can execute arbitrary code. Choose trusted verification commands that actually fail on regressions.

## Monitor, recover and clean up

Run these commands from the source checkout. Set `run_id` to the ID shown by `queue list`.

```sh
node "$cli" queue list
node "$cli" queue status "$run_id"
node "$cli" queue status "$run_id" --watch
node "$cli" queue status "$run_id" --json
node "$cli" queue resume "$run_id"
```

The terminal dashboard follows active tasks, stages, attempts, failures and completed work. Use `j` and `k` to scroll. In a live run, `q` or Ctrl+C requests cancellation. In a separate watcher `q` closes the view. Use `--json` for machine-readable output. A completed run exits 0, a failure exits 1 and cancellation exits 130.

Use `queue list` after an interrupted terminal. A saved run appears as `interrupted` when its controller PID is gone. Resume from the same checkout after confirming the prior controller and any recorded worker groups have stopped. The scheduler verifies accepted branch tips, keeps accepted work and retries interrupted assignments in fresh worktrees. Resume uses the pinned base even if the source branch moved. For noninteractive resume supply the original `--approve "$approval"`. Start a new queue to change the plan or to work from a newer base.

| Condition | Outcome and operator action |
| --- | --- |
| Test failure, invalid review, rejection, timeout or output overflow | The assignment can retry with backoff in a fresh worktree. Inspect the history after the retry allowance is exhausted. |
| Missing authentication or a reported quota limit | New work needing that provider pauses. Resolve account access or wait for quota before explicitly resuming. |
| Failed dependency | Its descendants remain blocked. Independent work can finish. |
| Dependency changes overlap | Composition stops if Git cannot combine the trees trivially. Serialize overlapping tasks with `after` and start a revised queue. |
| Another writer or a possibly live process group | Check the owner and reconcile active work before resuming. Never kill a process based only on a saved PID. |
| A branch changed since acceptance | Inspect the recorded commit and actual tip. Avoid reusing evidence for a changed branch. |

### Inspect and retain the result

Read `dir`, `base` and the accepted task's `branch` and `commit` from status JSON. The final `paginate` branch includes its prerequisite changes. Independent leaves have separate tips. If you need one integrated result, include a final implementation task that depends on all relevant leaves and verifies the combined behavior.

Set `run_dir`, `base`, `branch` and `commit` to the recorded values. Inspect the result in the private repository first.

```sh
git --git-dir="$run_dir/repo.git" diff --no-ext-diff --no-textconv "$base" "$commit"
```

If you approve bringing that tip into your working repository, this local fetch updates `FETCH_HEAD`. Compare its full ID to the accepted commit before creating a new local branch. Choose a fresh local branch name.

```sh
git fetch --no-tags --no-recurse-submodules "$run_dir/repo.git" "refs/heads/$branch"
test "$(git rev-parse FETCH_HEAD)" = "$commit" && git branch reviewed-pagination "$commit"
```

No queue command pushes, opens a PR or merges into a user branch. Those require a separate human decision and action. Recheck the diff and rerun the project's trusted tests against the actual integration target before delivery.

When you have inspected all attempts, explicitly confirm cleanup.

```sh
node "$cli" queue cleanup "$run_id" --confirm "$run_id"
```

Cleanup keeps the branches and run history. It refuses to force-remove dirty or unrecognized worktrees, including ones with ignored files. Inspect preserved files manually. Budget disk for retained repositories, retries and logs. The separate `memory wipe` command also leaves queue records intact.

## Architecture and safety assessment

- **Scheduler.** One foreground process owns writes per project. It reuses Arnstack's dispatch readiness, reservations, recovery transitions and history. Waiting dependencies never occupy worker slots. A ready assignment retains a slot through sequential tests and review. An unsuccessful attempt keeps its own branch for inspection.
- **Isolation.** A private bare repository at `<run directory>/repo.git` receives a shallow local copy of the approved commit with no configured remotes. Every attempt uses `arnstack/<id>-<attempt>`. Dependencies contribute their approved deltas once in topological order. Linear work reuses the prior commit. A join uses a temporary Git index and refuses content conflicts. Keep independent tasks on separate files.
- **Evidence.** The controller rejects ignored artifacts left by the builder, captures a local candidate commit, runs each approved test and checks the commit, index and working files again. The reviewer receives the task, full diff, commands, exit results and bounded output tails. It must return JSON with an explicit `approve` or `reject` verdict and nonempty reason. The controller checks the candidate again before acceptance. A passing exit code cannot prove test coverage. A fresh session can still share the builder's blind spots, so use different providers where useful and inspect sensitive changes yourself.
- **State.** Private project identity follows the existing checkout path and filesystem identity. `~/.arnstack/projects/<project-id>/queues/<run-id>/state.json` is replaced atomically. It contains prompts, commands, attempt histories, reported usage, redacted test excerpts and review reasons. Store it like source code. The directories are permission-restricted, without encryption or automatic remote backup. Keep the checkout and private directory in place through recovery.
- **Providers.** Codex uses ephemeral JSON execution with workspace writes for implementation and a read-only reviewer. It ignores custom user settings and execution rules. Claude Code uses restricted safe mode and a limited file-tool list. Both consume prompts on stdin. If set, `CODEX_HOME` and `CLAUDE_CONFIG_DIR` must be existing absolute directories outside the source checkout. These controls do not guarantee filesystem read isolation. The providers and tests may be able to read other files accessible to the current user.
- **Credentials.** Use normal provider login or the corresponding `CODEX_API_KEY` or `ANTHROPIC_API_KEY` environment variable. Optional `CODEX_HOME` and `CLAUDE_CONFIG_DIR` paths must be absolute and outside the checkout. Only the matching provider receives its selected variables. Proxy and extra CA environment variables are omitted. Tests get a temporary home and a reduced environment. Keep credentials out of the backlog, repository, prompts and output. Redaction and path checks cannot detect every secret.
- **Usage.** Status includes reported input and output token totals, with missing reports counted separately. Cached input is a subset of the normalized input count. These measurements do not predict cost or remaining account quota. The scheduler neither rotates accounts nor bypasses provider limits.
- **Resource limits.** The controller records a supervisor's process group before dispatch. Cancellation and timeouts target that group. Independently detached descendants can escape it. Git snapshots may contain up to 50,000 tracked files within `maxWorktreeBytes`. Temporary output, ignored files and total disk consumption need separate OS quotas. Symlinks, submodules, common credential paths and selected provider configuration files are refused. Each candidate must produce a nonempty UTF-8 text diff up to 256 KiB.
- **Residual risk.** Worktrees isolate Git changes. They cannot contain arbitrary host code. Tests can read accessible files, use the network, alter ignored artifacts or spawn more processes. Repository text and output may attempt prompt injection. Use a dedicated low-privilege account or a disposable VM with only the necessary network routes and provider credentials. Keep upstream write credentials out of that environment. A separate human should decide whether the reviewed commits are safe to promote.
