# Operate a private Connect registry

Deploy **one** Node process per organization with a local persistent disk. Use a reviewed checkout, Node 24 and the locked dependencies. The examples assume Linux. Run `node docs/connect-bank.mjs` after `npm ci` as a preflight in a checkout. This tests a disposable registry.

Prepare a private `registry.json` outside the checkout using the [registry configuration and permission guide](../connect-registry.md). Replace the demo identities, issue independent random credentials and keep only their SHA-256 hashes in the file. Use `strict: true`, grant exact provider IDs to consumer teams, and allow each approved dependency by both IDs and team names. Give provider teams reverse visibility only where they need impact analysis. That discloses the whole consumer manifest. Give an operations identity audit scope separately.

## Native Node

Use a dedicated system account and a root-owned checkout at `/opt/arnstack` with dependencies installed using `npm ci --omit=dev --ignore-scripts`. Confirm the Node binary path in [arnstack.service](arnstack.service). Set `"host": "127.0.0.1"`, `"port": 8787` and `"database": "/var/lib/arnstack/bank.db"`. From the checkout root with the absolute source config path in `CONFIG`, run once on a fresh host

```sh
sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin arnstack
sudo install -d -m 0750 -g arnstack /etc/arnstack
sudo install -m 0640 -g arnstack "$CONFIG" /etc/arnstack/registry.json
sudo install -m 0644 docs/connect-deploy/arnstack.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now arnstack
sudo systemctl status arnstack
```

Systemd creates the state directory. For other supervisors create that directory yourself with mode 0700 owned by the service account and run `node bin/arnstack.mjs org serve /etc/arnstack/registry.json` from the checkout under that account.

## Container

For a separate deployment, set `"host": "0.0.0.0"`, `"port": 8787` and `"database": "/data/bank.db"` in the external config. Grant read access to the image's node user (UID 1000) and restrict host access. Run from the checkout root with `CONFIG` set to its absolute path. Review and pin the base image digest in your deployment pipeline.

```sh
docker build -f docs/connect-deploy/Dockerfile -t arnstack-registry:local .
docker network create --internal bank-backend
docker volume create bank-registry-data
docker run -d --name bank-registry --network bank-backend --restart unless-stopped \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  --mount "type=bind,src=$CONFIG,dst=/etc/arnstack/registry.json,readonly" \
  --mount type=volume,src=bank-registry-data,dst=/data \
  arnstack-registry:local
docker logs bank-registry
```

Only attach the trusted proxy to this backend network alongside the registry. Route to `http://bank-registry:8787` inside that network. Keep the port unpublished. Recreate the container with the same volume when replacing the mounted file or upgrading the image.

## Ingress and identity

Use a TLS proxy on the same host. Follow the [SSO header contract](../connect-registry.md#connect-single-sign-on). Verify issuer, audience, signature and expiration, reject ambiguous credentials and overwrite both Arnstack headers after stripping caller credentials. Set the subject from the verified identity and inject an independent secret. Keep the subject mapping in the registry config. For CI bearer access use a separate protected route that strips proxy headers and forwards the bearer token. Redact all credentials from logs.

Set `ARNSTACK_REGISTRY` to the HTTPS origin and inject `ARNSTACK_REGISTRY_TOKEN` from a secret manager. Verify `arnstack org list` with a read identity and check that an unrelated team cannot see a private service. Confirm an unauthenticated request to `/services` fails. Verify the rejection in `arnstack org audit` using the auditor credential when the request reaches the registry.

## Scheduled refresh and release checks

Use a protected CI schedule and a post-merge job per team. Install the reviewed CLI on PATH, fetch authorized revisions and supply a private [inventory](../connect-index.md) outside the checkouts. Preview changes with `arnstack org index "$INVENTORY"`. With a write and check credential, a payments job can run

```sh
sh docs/connect-deploy/sync.sh "$INVENTORY" payments accounts
```

Publish provider teams first. Omit both IDs for sync alone. Fail the job on nonzero exit. Repeat `arnstack org check payments accounts` with a check-only credential at release time. Enforce policy in the calling system too. Prevent concurrent jobs for the same inventory and alert on failures or missed runs. Keep logs private as the output includes evidence. Never supply credentials to untrusted pull requests. Sync updates individual services and leaves removed inputs registered. Review `org impact` with adequate visibility before explicit removal.

## Recovery

Monitor process restarts, authenticated list requests, audit growth, permission denials and free disk. Rotate static secrets by replacing hashes and restarting. Revoke compromised credentials immediately. Export audit history separately for retention. The CLI shows only the latest 200 records.

Before upgrading, stop the service, snapshot the entire state directory or volume and save the matching config and software revision. Encrypt backups and restrict access. Restore to a separate private host using the same version and file permissions. Check list, policy and audit before routing clients there. If an upgrade fails, stop it before restoring the previous revision and snapshot. Reconcile any writes after the snapshot and reapply credential revocations before reconnecting ingress.

Return to the [Connect guide](../connect.md).
