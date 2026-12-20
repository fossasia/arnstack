# Index authorized services

Keep the inventory in a trusted, private directory outside the checkouts. Anyone who can edit this file can select paths to read, choose endpoints and send the specified environment tokens to them. Use reviewed checkouts and exports. Paths are relative to the inventory file. Each repository entry names one service root, so a monorepo can have several entries.

```yaml
repositories:
  - path: ../accounts
    id: accounts
    team: Core
    description: Returns account balances
    packages: ["@bank/accounts-sdk"]
    openapi: api/openapi.yaml
  - path: ../mobile
    manifest: arnstack.service.json
gateways:
  - type: kong
    team: Platform
    file: kong.yaml
  - type: aws
    id: checkout-edge
    team: Payments
    file: routes.json
internalHosts: [bank.example]
codekb:
  url: https://knowledge.example.org/mcp/mcp
  space: core
  tokenEnv: CODEKB_TOKEN
```

To read a branch per environment instead of the working tree, add `refs` to a repository as described in [Branches and environments](connect-environments.md). All sections are optional. Indexing needs at least one repository or gateway. Save the example as `org.yaml`, remove unused sources, then run from the inventory directory.

```sh
unset ARNSTACK_REGISTRY ARNSTACK_REGISTRY_TOKEN
export ARNSTACK_CATALOG="$HOME/.arnstack/catalog"
arnstack org index org.yaml
arnstack org sync org.yaml
arnstack org codekb org.yaml 'Payment*'
```

Review the preview before syncing. Both commands rescan the current inputs. Sync publishes each validated service through the configured catalog or registry. Evidence stays in command output. Use a scheduled CI job for periodic refresh with the same config path and persistent local storage. The sibling directory `org.yaml.index/` holds private generated manifests and a sync lock. A second sync of the same inventory fails while the lock exists. After a crashed sync, first verify no sync is running for that inventory, then remove only the empty stale directory with e.g. `rmdir org.yaml.index/.lock`. A local catalog identifies owners by canonical manifest path. An existing service published from another path will conflict. The remote registry uses authenticated team ownership, so an authorized writer can replace a team's previous declaration. Pin IDs and teams in the config and reserve a distinct ID for each source. Duplicate YAML keys, duplicate service IDs and ambiguous SDK owners fail before publication. Writes are per service. If a later write fails, earlier writes remain. Resolve the failure and rerun. Removing an input leaves existing catalog records in place.

## Strict registry sync

Sync visits services in inventory order and publishes each service's in-batch providers first. This includes inferred dependencies. A strict registry also requires an allow rule for each dependency. Providers outside the batch must already exist.

The example above spans several teams. Use it for local sync or preview. For remote sync, use a separate inventory and write credential per team. Publish provider teams first, configure cross-team visibility grants and declare external IDs in the consumer manifest's `consumes` array. Matching sees services in the current inventory and, during sync, the routes already published in the target catalog or registry.

For a dependency cycle, sync skips the edge back to a service already being visited and attempts each service once. An empty strict registry will reject a cycle if a required provider is missing. Register the services before introducing circular dependencies, then rerun sync with the complete declarations. Sync never strips dependencies to bypass a policy check.

## What the index reads

- A repository can declare the normal service manifest via `manifest`, otherwise Connect looks for `arnstack.service.json` then `connect.json`. Configured IDs and teams must agree. Without a manifest, set `team` and supply an ID and description. An unscoped npm package name can supply the ID. An OpenAPI title or package description can supply the description.
- Connect looks for `openapi.json`, `openapi.yaml` or `openapi.yml` at the root unless given an explicit path. It adds HTTP methods and path templates to capabilities. It also recognizes method and path lines in a manifest contract. It never resolves external references.
- SDK ownership comes from npm package names and explicit `packages` aliases. Runtime package dependencies, common JavaScript imports and HTTP calls whose first argument is a path string can add consumer edges. For example, `fetch('/accounts/42')` matches `GET /accounts/{id}`. A call to a literal dotted host is skipped as third party unless the host is internal: under a domain listed in `internalHosts` (subdomains included), under a private suffix such as `.local`, `.internal`, `.localhost` or `.home.arpa` (so `accounts.svc.cluster.local` counts), or a loopback or RFC 1918 address. List only domains your organization controls. A short host or interpolated base is ignored, so `` fetch(`${ACCOUNTS_URL}/v1/accounts/${id}`) `` and `requests.get(f"{BASE}/v1/accounts/{id}")` match `GET /v1/accounts/{id}`. A parameter may also sit inside a segment, so `fetch("/Products('7')")` matches `GET /Products('{key}')`. An interpolated segment only matches a whole `{param}` or `:param` route segment. Query strings are dropped. `fetch`, `got` and `ky` default to GET unless a literal `method` appears in options on the same line. A variable, spread or multi-line options object leaves the method unknown. Multiple candidate services suppress that HTTP inference. Concatenated URLs, URLs held in variables and complex routing can be missed. Test code or unrelated calls can yield false positives. Review the file and line evidence.
- SQL table declarations, Prisma models and selected database library imports produce evidence only. Connect never connects to databases, runs repository code or clones repositories. It reads common source extensions up to 1 MiB and metadata up to 4 MiB. It skips symlinks in the source walk, hidden files, common build and vendor directories, environment files and common credential filenames. It cannot detect all embedded secrets. Keep them out of authorized source and metadata. Manifest fields, package descriptions, route templates and evidence identifiers must be safe to share.

## Gateway sources

Use a sanitized Kong declarative export with named services and inline routes. Each service name becomes a catalog ID. Set a gateway `id` to group all routes under one service instead. For live reads, replace `file` with the [Kong Admin API](https://developer.konghq.com/admin-api/) base `url` and optionally `tokenEnv` for the Kong-Admin-Token header. Connect pages through services and their routes. Regex paths, paths outside the RFC 3986 path character set and host-only routes are skipped.

For AWS HTTP APIs use [AWS CLI get-routes](https://docs.aws.amazon.com/cli/latest/reference/apigatewayv2/get-routes.html) output, including the Items array.

```sh
aws apigatewayv2 get-routes --api-id abc123 --output json > routes.json
```

For live reads replace `file` with `apiId: abc123`. Connect invokes AWS CLI v2 with the current profile and region. Default routes are skipped. Use one ID per API. For an OpenAPI export, use the repository OpenAPI option instead.

## CodeKB lookup

[AWSlabs CodeKB](https://github.com/awslabs/codekb/blob/main/docs/mcp.md) runs separately and manages its own spaces. Connect uses MCP Streamable HTTP to call [search_components](https://github.com/awslabs/codekb/blob/main/backend/src/mcp/tools/query_tools.py) with the configured space prefix and a wildcard pattern. The response includes only component names, types, file paths and line numbers. Treat them as untrusted. This is a separate lookup and never publishes source or uploads checkouts. Omit `tokenEnv` for a local unauthenticated server. For a protected deployment provide a current bearer access token through that environment variable. Login and refresh happen outside Connect. HTTP endpoints require HTTPS except on loopback. Redirects are disabled.
