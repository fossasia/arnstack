# Self-host the Connect registry

One Node process stores the organization's service manifests and audit history in SQLite. Run it under a dedicated account in a private directory on persistent local storage. Use a separate database and secrets per organization. The examples below use the [banking manifests](connect.md) and an installed `arnstack` CLI.

## Start a local instance

Run from the checkout root. This example generates two independent random credentials. Keep the terminal open for the client commands below.

```sh
umask 077
state="$(mktemp -d)"
accounts_key="$(openssl rand -hex 32)"
payments_key="$(openssl rand -hex 32)"
registry_hash() { printf %s "$1" | openssl dgst -sha256 -r | cut -d' ' -f1; }
cat > "$state/registry.json" <<EOF_CONFIG
{
  "database": "bank.db",
  "host": "127.0.0.1",
  "port": 8787,
  "strict": true,
  "tokens": [
    {
      "subject": "accounts-ci", "team": "Core Banking",
      "sha256": "$(registry_hash "$accounts_key")", "scopes": ["read", "write", "audit"]
    },
    {
      "subject": "payments-ci", "team": "Money Movement",
      "sha256": "$(registry_hash "$payments_key")", "scopes": ["read", "write", "check"]
    }
  ],
  "grants": [
    {"from": "Core Banking", "to": "Money Movement", "services": ["accounts"]}
  ],
  "allow": [
    {
      "consumer": "payments", "consumerTeam": "Money Movement",
      "provider": "accounts", "providerTeam": "Core Banking"
    }
  ]
}
EOF_CONFIG
arnstack org serve "$state/registry.json" &
registry_pid=$!
```

Wait for the listener to start, then run

```sh
unset ARNSTACK_CATALOG
export ARNSTACK_REGISTRY=http://127.0.0.1:8787
export ARNSTACK_REGISTRY_TOKEN="$accounts_key"
arnstack org publish docs/connect/accounts.json
export ARNSTACK_REGISTRY_TOKEN="$payments_key"
arnstack org publish docs/connect/payments.json
arnstack org list
arnstack org check payments accounts
export ARNSTACK_REGISTRY_TOKEN="$accounts_key"
arnstack org audit
kill "$registry_pid"
unset ARNSTACK_REGISTRY ARNSTACK_REGISTRY_TOKEN accounts_key payments_key
```

Money Movement sees both services and the check returns `{"allowed":true}`. Core Banking sees only accounts through list. A reverse grant would let Core Banking discover payments through impact. For production, use a persistent config path, keep credentials in a secret manager, and assign audit to a dedicated operator. Relative database paths resolve beside the config file. Restart after changing policy, replacing token hashes or revoking credentials. Static tokens have no automatic expiry. Use fresh random secrets for each identity and rotate regularly.

## What the registry enforces

| Scope | Endpoint | Effect |
| --- | --- | --- |
| `read` | `GET /services` | Returns the caller's team entries and exact grants. Filtering happens before search, discovery and impact. |
| `write` | `POST /agents` | Creates a service with an agent URL. Returns HTTP 409 for any existing or reserved ID, including the caller’s own team’s IDs. |
| `write` | `POST /services`, `DELETE /services/ID` | Publishes a validated JSON manifest up to 256 KiB or removes a service. |
| `check` | `GET /check/CONSUMER/PROVIDER` | Returns a boolean decision for the caller's consumer team. |
| `audit` | `GET /audit` | Returns the latest 200 records across all teams, newest first. |

The first publisher reserves an ID for their authenticated team. Every writer on that team may update or remove it. Removal keeps the reservation across restarts. Team names are case sensitive. Visibility covers the entire manifest including dependency names. Writers can infer reserved names from conflicts. Keep secrets, personal data and customer examples out of all fields.

Checks default to denial. Both services must exist, the caller must own the consumer, the consumer must declare the provider in `consumes`, the provider must be visible and one `allow` rule must match all four values. Same-team calls also need a rule. With `strict` enabled every dependency must pass at publication time. Publish providers first. Cycles need an initial publication without dependencies or a controlled import with strict mode off. By default `strict` is false so teams can inventory unapproved dependencies. A policy change or provider deletion can invalidate an existing dependency. Recheck at the point of use and deny on errors. The registry does not intercept service traffic or interpret free-text `policies`.

## Environments

Services are stored per environment under `/env/<name>/`. A token or SSO user can carry `"environments": ["dev"]` to limit its writes. See [Branches and environments](connect-environments.md).

## Connect single sign-on

Use a trusted reverse proxy that validates your identity provider's access tokens. Add this top-level object to the config, replacing the placeholder with the lowercase SHA-256 digest of an independent random proxy secret.

```json
{
  "sso": {
    "proxySha256": "<64 hex digits>",
    "users": [
      {"subject": "employee-1234", "team": "Money Movement", "scopes": ["read", "check"]}
    ]
  }
}
```

1. Configure the proxy to accept a single trusted issuer, verify signature, issuer, expiry and registry audience, and reject invalid or missing credentials. Derive the subject from the verified stable `sub` claim.
2. Strip incoming `Authorization`, `X-Arnstack-Subject` and `X-Arnstack-Proxy` before forwarding. Set `X-Arnstack-Subject` to the verified subject and `X-Arnstack-Proxy` to the raw proxy secret from the proxy's secret store. Reject ambiguous or repeated authentication headers. The registry maps exact subjects to teams and scopes. Mixed proxy and bearer credentials fail.
3. Set `ARNSTACK_REGISTRY` to the HTTPS proxy URL and `ARNSTACK_REGISTRY_TOKEN` to the user's short-lived access token obtained from your identity provider. Run `arnstack org list`. For automation with static registry tokens, use a separate protected TLS route forwarding only the bearer header. Omit `tokens` for SSO-only deployments.

Keep the backend on loopback. Only use `"host": "0.0.0.0"` inside an isolated container network restricted to trusted ingress. Never publish the plaintext backend port. Encrypt cross-host hops, terminate TLS at ingress, rate-limit requests and redact authentication headers in all logs. Clients reject redirects and require HTTPS except for HTTP on 127.0.0.1.

SQLite records UTC time, configured identity and team, action, service IDs, HTTP status and check outcome (1 or 0). Authentication failures omit identity and IDs. Writes and audit inserts commit together. Protect the database and backups as sensitive data. Audit history grows without automatic pruning. Monitor disk usage, archive history externally for tamper resistance and use a SQLite-aware backup or stop the server before copying the database.
