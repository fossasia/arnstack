# Migrate API and SDK references across checkouts

Start with `arnstack org impact accounts` against your trusted catalog. Review the
direct and downstream consumers with their owners. Create a private JSON config
outside the repositories. Each key under `consumers` must be in that impact
list. The provider must be published. Omitted consumers appear in `unmapped`
for follow-up and their files stay untouched.

For the [sample services](connect/), save this example as `upgrade.json`
alongside your local `payments` and `mobile` directories. Adjust the paths and
literals to your actual code.

```json
{
  "provider": "accounts",
  "consumers": {
    "payments": {
      "checkout": "./payments",
      "edits": [
        { "file": "src/client.js", "from": "/v1/accounts/", "to": "/v2/accounts/", "count": 1 }
      ]
    },
    "mobile": {
      "checkout": "./mobile",
      "edits": [
        { "file": "package.json", "from": "\"@bank/accounts\": \"1.2.0\"", "to": "\"@bank/accounts\": \"2.0.0\"", "count": 1 }
      ]
    }
  }
}
```

Use trusted, idle local checkouts. Only the config supplies paths and replacement
rules. Checkout paths can be absolute or relative to the config. Targets must be
regular UTF-8 files named relative to the checkout using forward slashes.
Traversal, links within the checkout, and Git metadata under `.git` are refused.
Rules for a file run in order. Each literal must match exactly `count` times,
including occurrences in comments and strings. Use enough surrounding text to
distinguish the intended references.

```sh
arnstack org migrate upgrade.json
# Review paths, replacements, before/after SHA-256 hashes and unmapped consumers.
arnstack org migrate upgrade.json --apply
# Inspect the changes and run each project's own validation. To undo the migration:
arnstack org migrate upgrade.json --rollback
```

The first command writes only a local plan beside the config in
`upgrade.json.migration.json`. Apply requires that plan and checks the config,
impact membership, target paths, permissions and file hashes again before
writing. It parses changed JSON and checks the resulting bytes on disk. It
doesn't execute commands, regenerate dependency locks, run builds, commit or
push. Review compatibility and update related files separately.

The plan becomes a private backup containing **full original file contents**
before the first checkout changes. Protect it like the source code. Keep the
config, backup and checkouts in place until you accept or undo the changes.
Each replacement uses a same-directory rename. A failed apply attempts to undo
completed writes. After interruption, confirm no migration is running before
removing a stale empty `upgrade.json.migration.json.lock` directory and using
`--rollback`. Recovery accepts original or migrated bytes and refuses to
overwrite later edits. Save those edits separately and reconcile any drift
before retrying. Successful rollback removes the backup. To accept the migration,
archive the backup securely or delete it after review.
