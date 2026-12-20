# Branches and environments

An organization runs several versions of each service at once: production from `main`, dev from `develop`, perhaps staging from a release branch. Connect keeps one namespace per environment, so their contracts, dependencies and data stores never overwrite each other, and `org drift` tells you what promoting a branch would break.

## Name a branch per environment

Add `refs` to each repository in the inventory. Keys are environment names (lowercase letters, digits, dots, hyphens or underscores, up to 32 characters). Values are branches, tags or commits.

```yaml
repositories:
  - path: ../accounts
    id: accounts
    team: Core
    refs: { production: main, staging: release/2027.1, dev: develop }
  - path: ../payments
    id: payments
    team: Money
    refs: { production: main, dev: develop }
  - path: ../tooling
    id: tooling
    team: Platform
```

Connect reads each ref straight from Git objects into a private scratch directory that it deletes afterwards. The repository path only has to exist on that ref, so a service folder added on `develop` is indexed for dev even while `main` is checked out. Regular and executable files are read; symlinks and submodules are skipped. It never checks out a branch, so your working tree, index, HEAD and uncommitted edits stay exactly as they are, and you only need one clone per repository. Each entry records `environment`, `ref` and the resolved `commit`.

- A repository with `refs` joins only the environments it names. Others report it under `skipped`.
- A `path` inside a larger checkout, such as one service of a monorepo, reads only that subdirectory at the ref. If the subdirectory does not exist at that ref, the repository is reported under `skipped`.
- A repository without `refs` is read from its working tree in every environment. Its entry records the current branch, and the commit only when the tree has no uncommitted or untracked changes.
- Gateway exports have no branches, so they are published into each environment as configured.

```sh
arnstack org index org.yaml --env dev     # preview one environment
arnstack org sync org.yaml                # sync every environment named in refs
arnstack org sync org.yaml --env production
arnstack org envs                         # list environments with published services
```

Every org and agent command takes `--env <name>`, or reads `ARNSTACK_ENV`, and then works inside that environment: `list`, `search`, `impact`, `duplicates`, `publish`, `remove`, `check`, `migrate`, `mcp` and `agent discover`. Without it, commands use the unnamed default namespace from before environments existed, so existing catalogs keep working. Run one MCP server per environment, for example `arnstack org mcp --env production`.

## What each entry adds

- `calls`: each HTTP call matched to a route, as `<provider> <METHOD> <route>`. Calls that look like this organization's API but match no known route are kept as `* <METHOD> <path>`, with interpolated segments shown as `{}`. They are what `drift` uses to spot a consumer left behind.
- `datastores`: database libraries found in package dependencies or imports (JavaScript and Python), and `table <name>` for SQL and Prisma declarations. Search them, for example `arnstack org search "table balances" --env production`.

Sync also passes the services already published in the target environment to the indexer, so an inventory that holds only one team's repositories still resolves calls to other teams' routes. Publish providers first. A write-only registry token that cannot list services still syncs, without that enrichment.

## Check a promotion with drift

```sh
arnstack org drift dev production
```

The result lists services `added` and `removed`, per-service `changed` fields (version, ref, commit, contract, capabilities, consumes, calls, data stores), `order`, which puts providers before their consumers, and `risks`:

- `needs-provider`: the dev version calls a route the production provider does not serve yet. Promote the provider first.
- `breaks-consumer`: the dev version drops a route that a production consumer still calls. The advice says whether that consumer's dev version has moved off the route.
- `unserved-call`: a dev service calls a path that no dev service serves but a production service does.
- `missing-provider`: a dev service consumes a service missing from production.

Drift compares published declarations and the calls Connect could match. It cannot see calls built entirely at runtime, response-shape changes inside a route or database column changes. Treat an empty risk list as "nothing found", not as proof of safety. The MCP server exposes the same check as the read-only `drift` tool with `from` and `to` arguments.

## Registry environments

The registry stores each environment under `/env/<name>/...`, for example `GET /env/dev/services`. `GET /environments` lists them. Audit stays global and records the environment of each request. Databases created before this change are upgraded in place on start: existing services move into the default namespace.

- A team that publishes an ID in any environment owns that ID in every environment, so another team cannot claim it in a new one.
- Add `"environments": ["dev"]` to a token or SSO user to limit its writes, for example for a CI job that builds `develop`. Use `"default"` for the unnamed namespace; `default` and `env` cannot name an environment. Reads are not limited.
- Grants and allow rules apply to every environment. Strict checks look up providers in the same environment.

See the [runnable demo](connect-org.mjs) (`node docs/connect-org.mjs`) for the whole flow with four repositories, a Kong export, MCP and a registry with per-team and dev-only tokens.
