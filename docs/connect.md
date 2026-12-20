# Arnstack Connect

Before changing a balance response, find the owners of downstream callers, inspect their contracts and check which teams may call the API. Choose a local catalog for a trusted workspace or a self-hosted SQLite registry for team access and auditing.

## Run the banking demo

From the checkout after `npm ci` or from the installed package directory, run

```sh
node docs/connect-bank.mjs
```

The [automated example](connect-bank.mjs) starts a registry and an authenticated team agent on ephemeral loopback ports. It creates three temporary repositories, indexes OpenAPI and SQL metadata, checks HTTP call evidence and syncs each team separately. A second sync updates the accounts version. Payments can read accounts but cannot delete it. An auditor verifies the rejection. The demo then checks downstream impact, asks about the balance contract, tracks delegated work and applies and rolls back a payments client change. It uses disposable credentials, synthetic fixtures and no external services. A failed assertion exits nonzero.

## Set up your organization

- [Deploy and operate the registry](connect-deploy/README.md) with systemd or Docker and schedule CI refreshes.
- [Configure access](connect-registry.md) with team grants, SSO, policy checks and audit scopes.
- [Index repositories and gateways](connect-index.md) and query CodeKB.
- [Register and consult team agents](connect-agents.md) with explicit endpoint approval.
- [Plan, apply and roll back migrations](connect-migrate.md) in selected checkouts.
- [Index branches per environment](connect-environments.md), such as production from `main` and dev from `develop`, and check promotions with `org drift`.
- [Port upstream fixes into a long-lived fork](connect-upstream.md) with Git, leaving only real conflicts to an agent.

For a remote session set `ARNSTACK_REGISTRY` to your HTTPS registry origin and inject `ARNSTACK_REGISTRY_TOKEN` from a secret manager. The registry takes precedence over `ARNSTACK_CATALOG`. An explicit `--catalog /absolute/path` selects local storage. Search, impact and duplicate detection see only visible entries. Run `arnstack org duplicates` for shared endpoint patterns and normalized capability names. Verify candidates with their owners before consolidating services.

## Explore a local catalog manually

Run this in a POSIX shell from the Arnstack checkout after installing dependencies, or from the installed package directory. The example copies three packaged manifests into separate working directories. No network service is required for lookup.

```sh
unset ARNSTACK_REGISTRY ARNSTACK_REGISTRY_TOKEN
package_dir="$PWD"
demo="$(mktemp -d)"
export ARNSTACK_CATALOG="$demo/catalog"
bank_cli() { node "$package_dir/bin/arnstack.mjs" "$@"; }
for repo in accounts payments mobile
do
  mkdir "$demo/$repo"
  cp "docs/connect/$repo.json" "$demo/$repo/arnstack.service.json"
  (cd "$demo/$repo" && bank_cli org publish)
done
bank_cli org list
bank_cli org search "balance INR"
bank_cli org impact accounts
bank_cli agent discover balance
```

[Accounts](connect/accounts.json) publishes a balance contract, policy notes and a synthetic response. [Payments](connect/payments.json) consumes accounts. [Mobile](connect/mobile.json) consumes payments. Impact returns payments first and mobile second. It follows declared dependencies transitively, includes each consumer once and excludes the queried ID. Missing or stale declarations can hide consumers. Search matches all case-insensitive terms across the manifest. Discovery restricts matches to entries with an agent URL. Omit its query to list all configured agents.

To try a question, start the bundled loopback example in a second terminal from the package directory with `node docs/connect-demo.mjs`. Confirm it started successfully. In the original shell run

```sh
bank_cli agent ask accounts "What units does amountMinor use?" --url http://127.0.0.1:8765/a2a
```

The demo returns the same published contract, policies and example for every question. Stop it with Ctrl+C. In real use, verify the destination independently before passing its exact URL. Use HTTPS or loopback HTTP without credentials, query strings or fragments. This example uses unauthenticated A2A v0.3 JSON-RPC `message/send`. For authenticated operations and task tracking use the [team agent](connect-agents.md). Keep secrets and customer data out of questions, command history and manifests.

## Publish your own service

For local publication, unset `ARNSTACK_REGISTRY` and `ARNSTACK_REGISTRY_TOKEN`. Choose a private directory outside your checkouts. Set `ARNSTACK_CATALOG` in every participating shell or append `--catalog /absolute/path` to a command to override it. Connect requires this explicit choice even for initialization. With the CLI installed, run these commands from your service root.

```sh
export ARNSTACK_CATALOG="$HOME/.arnstack/bank-catalog"
arnstack org init
# Edit arnstack.service.json before publishing.
arnstack org publish
```

Initialization creates only the local template and refuses to overwrite existing files. Publish reads that file or a supplied path such as `arnstack org publish services/accounts.json`. It copies a validated snapshot into the catalog. It never scans code or publishes automatically.

- Supply a unique `id` of 1–64 lowercase ASCII letters, digits, dots, hyphens or underscores, starting with a letter or digit. Supply nonempty `team` and `description` strings.
- Optional `capabilities`, `policies` and `examples` hold arrays of nonempty strings. Use service IDs in the optional `consumes` array.
- Optional `version`, `contract` and `agent` are strings. The contract can describe an interface or point to its documentation. Connect never fetches it. Unknown fields fail validation.

Publish again from the same resolved path to update an entry. A different path claiming that ID fails as a duplicate. Coordinate before moving or renaming a service. Remove the old snapshot with `arnstack org remove accounts`, then publish the new file. Removal leaves the source intact. After a writer crash, first verify no writer is active for that ID, then remove only the empty stale directory with e.g. `rmdir "$ARNSTACK_CATALOG/service-accounts.json.lock"`. Agent registration uses `agents/<id>.json.lock` the same way, and inventory sync uses a lock described in [Connect index](connect-index.md).

Anyone with catalog write access can replace or remove records. The path check prevents accidental collisions. Filesystem permissions provide access control. This local catalog provides no organization authentication, replication or automatic freshness checks. Policies are descriptive and need enforcement in your services. Treat catalog contents and agent replies as untrusted data.

## Connect an MCP client

For a client supporting `mcpServers`, substitute your actual absolute catalog path and ensure the installed CLI is on the client's PATH.

```json
{
  "mcpServers": {
    "arnstack": {
      "command": "arnstack",
      "args": ["org", "mcp", "--catalog", "/absolute/path/to/bank-catalog"]
    }
  }
}
```

For remote access remove the `--catalog` pair and pass the registry environment through the client's protected settings with read scope. Add check scope for the `policy` tool. Supply `--config /absolute/path/to/org.yaml` with a trusted inventory for `codekb` lookup.

The stdio server reads the current catalog on each call. Its standard read-only tools include `search` and `discover` with a nonempty `query` string, `impact` with an `id` string and `duplicates` with no arguments. Results contain matching manifests as JSON text. Clients can see the returned metadata and may forward it to a model. Only connect trusted clients. Publishing, removal and sending questions stay outside the MCP tools.
