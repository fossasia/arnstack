# Ask a team agent and track a delegated task

Start the bundled team agent from the checkout in one terminal. It binds to IPv4 loopback and uses only the selected manifest. Review its description, capabilities, contract, policies and examples for disclosure before starting.

```sh
node bin/arnstack.mjs agent serve docs/connect/accounts.json --port 8765
```

In a second terminal at the same checkout, create a scratch catalog. Verify the RPC URL independently with the owning team before using an external agent.

```sh
unset ARNSTACK_REGISTRY ARNSTACK_REGISTRY_TOKEN
export ARNSTACK_CATALOG="$(mktemp -d)"
connect_cli() { node bin/arnstack.mjs "$@"; }
url=http://127.0.0.1:8765/a2a
connect_cli agent register bank "Core Banking" --url "$url"
connect_cli agent discover balance
connect_cli agent ask bank "What units does amountMinor use?" --url "$url"
connect_cli agent delegate bank "Show a balance example" --url "$url"
```

Copy the returned Task's `id` into `task`. Use the same service and approved destination on each call.

```sh
task='replace-with-returned-task-id'
connect_cli agent status bank "$task" --url "$url"
```

To try cancellation, submit a fresh task and cancel immediately.

```sh
task=$(connect_cli agent delegate bank "Explain the balance policy" --url "$url" |
  node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).id")
connect_cli agent cancel bank "$task" --url "$url"
connect_cli agent status bank "$task" --url "$url"
```

The loopback agent answers questions immediately. Delegated work waits three seconds to allow cancellation, then returns guidance as a text artifact. It selects examples using query terms and always includes the service description, contract and policies when present. It never executes code or calls a model. At most 256 tasks are held in memory. Finished tasks can be evicted when full. Stop with Ctrl+C to clear all tasks.

## Register with a shared registry

With `ARNSTACK_REGISTRY` and `ARNSTACK_REGISTRY_TOKEN` configured, `agent register` uses the registry's write scope and `POST /agents` to create a new service from the card. The registry returns HTTP 409 if the ID already exists, including IDs reserved after removal and services owned by your own team. Older servers without this endpoint reject the request. The CLI never retries it as a service update.

To attach or update an endpoint on an existing service, add the verified RPC URL as the `agent` field in its full source manifest. Keep the contract, dependencies and policies intact. Review the complete manifest and run `arnstack org publish arnstack.service.json` with the owning team's write credential. Publication replaces the entire declaration.

## Trust and interoperability

- Registration fetches `/.well-known/agent-card.json` at the supplied origin and requires the exact supplied RPC URL in the [A2A v0.3 JSON-RPC card](https://a2a-protocol.org/v0.3.0/specification/). The operator chooses the service ID and team. Description, version, skill names and examples come from the card. Verify those claims independently. Card signatures are not checked.
- Requests require HTTPS or loopback HTTP, reject URL credentials, queries, fragments and redirects, time out after 15 seconds and limit replies to 1 MiB. Keep secrets and private data out of prompts and manifests. Treat replies as untrusted data.
- For bearer authentication, set `ARNSTACK_AGENT_TOKEN` through your secret manager and add `--auth` on the server and each client request, including registration. This sends the same token to the well-known card path during registration and to the approved RPC endpoint during task operations. Only use this option when you trust both paths. All callers sharing a token share access to tasks. Without authentication any local client can use the loopback service.
- `ask` sends one `message/send` and accepts a Message or Task. `delegate` requests nonblocking delivery and requires a Task. External agents can perform real actions or finish immediately. Review the exact task text before sending. If a reply is lost, check with the owner before retrying. `status` uses `tasks/get` and `cancel` uses `tasks/cancel`. A terminal task may refuse cancellation. There is no background polling, streaming or push subscription.
- MCP lookup tools are read-only. When configured, `policy` takes `consumer` and `provider`, `duplicates` takes no arguments and `codekb` takes a `query`. MCP does not expose delegation or cancellation.
