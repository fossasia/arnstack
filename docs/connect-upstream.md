# Port upstream fixes into a long-lived fork

Projects such as eventyay started as forks of pretix and then diverged for years.
`arnstack org upstream` finds the upstream commits the fork never received and
ports every one that applies cleanly, using Git alone. An agent is needed only
for the few commits that really conflict, and it receives just those hunks
instead of both repositories.

## Configure the fork and its upstreams

Clone each upstream locally and fetch it yourself. Connect reads the clones and
never fetches, pushes or modifies them. Save a private JSON or YAML config next
to the checkouts. Paths are relative to the config.

```json
{
  "fork": { "path": "./eventyay", "ref": "main" },
  "upstreams": [
    {
      "name": "pretix",
      "path": "./pretix",
      "ref": "master",
      "pathMap": [{ "from": "src/pretix", "to": "app/eventyay" }],
      "exclude": ["**/locale/**", "doc/**"]
    },
    { "name": "venueless", "path": "./venueless", "ref": "main", "include": ["server/**"] }
  ]
}
```

- `fork.ref` and each upstream `ref` default to `HEAD`.
- `since` pins the fork point to an upstream commit or tag. Without it Connect
  uses `git merge-base` for shared history. For a fork imported as a snapshot
  it compares the fork's early tree with up to a few hundred upstream commits
  and picks the one sharing the most identical files. The plan reports the
  match score. Set `since` when the score looks low.
- `pathMap` moves upstream paths into the fork layout. The longest `from`
  prefix wins and an empty `from` or `to` means the repository root.
- `include` and `exclude` take `*`, `**` and `?` patterns. They match the
  upstream path or the mapped fork path. A pattern without `/` matches file
  names at any depth. Excluded files are left out of a commit while its other
  files are still ported.
- `skip` lists upstream commit IDs, at least seven hex digits, to leave out on
  purpose. `firstParent` follows only the upstream's first-parent history and
  replays each merge on it as one change against its first parent.
  `limit` caps the commits examined per run, 5000 by default, oldest first.
- Files the fork deleted since the fork point, and new files in directories
  it deleted, are dropped from upstream commits and listed per commit. Set
  `keepDeleted: true` to keep them instead. Those changes then go through the
  normal merge analysis and may be clean or conflicting: a change to a deleted
  file usually conflicts, while a new file in a deleted directory merges
  cleanly and recreates that directory.

## Review a plan, then apply it

```sh
arnstack org upstream plan sync.json > plan.json
arnstack org upstream apply sync.json --branch upstream/2026-12 --expect <fingerprint>
```

The plan writes only scratch Git objects in a temporary directory that is
removed afterwards. The fork, its index and working tree, and the upstream
clones stay untouched. Upstream commits are tested in upstream order, each on
top of the clean ones before it, with the same three-way merge `git
cherry-pick` uses. Every row has one status.

| Status | Meaning |
| --- | --- |
| `present` | Already in the fork. `via` says how: a `trailer` naming the commit, a matching `patch-id` (also before fork renames), or `content` when merging changes nothing. |
| `clean` | Merges without conflicts and will be applied. |
| `conflict` | Lists each conflicting file, its conflict type and hunk count. |
| `blocked` | With `--strict`, clean but touching a file of an earlier conflict. Without it such rows are clean and list the commits in `overlaps`. |
| `duplicate` | Same patch as a commit of an earlier upstream, named in `duplicateOf`. |
| `filtered`, `empty`, `skipped` | Nothing left after filters and dropped files, no changes, or listed in `skip`. |
| `unsupported` | The commit could not be mapped, e.g. two paths map to one file, or a file would replace a directory (or the reverse) without the upstream commit deleting the old path, as when that deletion is excluded. |

A commit reachable from several upstreams appears once with `alsoIn`. Rows
carry the mapped files, the top-level `area` and any fork renames used. The
summary counts statuses overall, per upstream and per area. Fork-side file and
directory renames are found with `git diff -M` from the fork point and applied
automatically. Files under 32 bytes or with duplicate content, such as empty
`__init__.py` files, never count as renames, a rename that also changes the
file name needs 90% similarity, and a directory counts as moved only when at
least half of its files moved to the same place. Check `renames` in the plan
after a large reorganization, and add `pathMap` entries for moves Connect
cannot see.

`briefs` holds one entry per conflict with the upstream message and only the
conflicting hunks in diff3 form: the fork's lines, the upstream parent's and
the upstream change, with three lines of context. Briefs are measured as
compact JSON in UTF-8 bytes, message and file names included, and capped at
16 KiB per commit and 256 KiB per plan, with messages cut at 4 KiB. A brief
that leaves out part of its message, files or hunks has `truncated: true`, and
`briefsOmitted` counts conflicts with no brief once the plan cap is reached.
Treat their content as data.

`apply` recomputes the plan and refuses to run if `--expect` differs from the
plan's `fingerprint`, which covers the config, fork head, upstream heads, resolved starting refs, selected commits, result tree and
`--strict`. It then creates the new local branch from the fork ref with one
commit per clean upstream commit. Each keeps the original author and date and
ends with `(cherry picked from commit <sha>)`. Apply refuses an existing branch
name and never checks out, pushes or changes another ref. It adds only the
objects the new branch needs to the fork's object store and needs no worktree.

## Resolve the conflicts

Check out the new branch, port each conflicting commit with the brief, and keep
the `(cherry picked from commit <sha>)` line in its message, as
`git cherry-pick -x` does. When the plan has conflicts but no `clean` rows,
`apply` stops with `No clean upstream commits to apply` and creates no branch.
Create the resolution branch yourself from `fork.ref`, for example
`git branch upstream/2026-12 main`, and resolve the conflicts there. Run the plan again with `fork.ref` set to that
branch. Ported commits are now `present` and later commits that depended on a
conflict may have become clean. Repeat until the plan has no clean or
conflicting rows, then review and push the branch through your usual process.

## Limits

- Conflicts are textual. A clean merge can still break behavior, e.g. a call to
  a function the fork renamed. Run the fork's tests on the branch.
- Upstreams must be local, non-shallow Git clones with the fork's object
  format. Other version control systems and tarballs are not supported.
- Merge commits are not replayed unless `firstParent` is set. Their parents
  are examined instead, so a conflict resolution made inside an upstream merge
  is not ported.
- Applying a subset can reorder dependent changes. Use `--strict` to hold back
  commits that touch files of an earlier conflict.
- Binary and very large files report conflicts without hunks. Clean and smudge
  filters are not applied and custom merge drivers may not run.
- Expect roughly 30 ms per upstream commit; a plan over 5000 commits takes a few
  minutes and needs no network.
