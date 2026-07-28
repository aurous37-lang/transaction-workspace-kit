# Transaction Workspace Kit

A provider-neutral TypeScript library and CLI for creating or linking temporary
GitHub and GitLawb workspaces to an application transaction, job, order, or
agreement.

The provisioning layer is standalone and does not depend on a marketplace,
payment ledger, database, or specific HTTP framework.

## What it does

- Creates or links private GitHub repositories.
- Invites scoped GitHub collaborators and installs signed HTTPS webhooks.
- Creates private GitLawb repositories through the `gl` CLI.
- Creates time-bounded GitLawb UCAN delegation references for actor DIDs.
- Returns only hashed delegation references; raw UCAN output is not exposed.
- Verifies GitHub and GitLawb HMAC webhook signatures.
- Supports deterministic dry runs that perform no external mutations.

## What it does not prove

A workspace binding does not prove that off-chain work was delivered, accepted,
licensed, or paid for. Applications must independently bind the returned
workspace identifier and evidence to their transaction and settlement rules.
Webhook delivery IDs must be persisted by the caller for replay protection.

## Install

```bash
npm install
npm run build
```

Node.js 20 or newer is required. The GitLawb adapter uses the `gl` executable
provided by the optional `@gitlawb/gl` dependency; set `GITLAWB_CLI_BIN` if it
is installed elsewhere. GitLawb currently supports macOS and Linux. On Windows,
run the GitLawb adapter inside WSL; the GitHub adapter remains cross-platform.

## CLI

Inspect configuration without creating anything:

```bash
npm run build
node dist/cli.js profiles
```

Preview a GitHub workspace:

```bash
node dist/cli.js provision \
  --provider github \
  --transaction-id order-123 \
  --title "Implement settlement verifier"
```

Create a GitHub workspace:

```bash
GITHUB_TOKEN=... GITHUB_OWNER=example-org \
node dist/cli.js provision \
  --provider github \
  --transaction-id order-123 \
  --title "Implement settlement verifier" \
  --collaborator reviewer:push \
  --live \
  --confirm-create
```

Create a GitLawb workspace with a scoped actor delegation:

```bash
GITLAWB_NODE_URL=https://node.gitlawb.com \
node dist/cli.js provision \
  --provider gitlawb \
  --transaction-id order-123 \
  --title "Implement settlement verifier" \
  --actor-did did:key:example \
  --live \
  --confirm-create
```

Preview mode is the default and performs no provider writes. A create operation
becomes live only when both `--live` and `--confirm-create` are supplied. The
legacy `--dry-run` flag remains accepted for explicit previews but cannot be
combined with `--live`.

## Library

```ts
import { GitHubWorkspaceAdapter } from 'transaction-workspace-kit';

const adapter = new GitHubWorkspaceAdapter({
  token: process.env.GITHUB_TOKEN,
  owner: process.env.GITHUB_OWNER,
  webhookUrl: process.env.GITHUB_WEBHOOK_URL,
  webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
});

const workspace = await adapter.provision({
  provider: 'github',
  mode: 'create',
  transactionId: 'order-123',
  title: 'Implement settlement verifier',
  participants: [{ login: 'reviewer', permission: 'push' }],
});
```

Both adapters accept injected network or command runners, allowing applications
to test transaction flows without external side effects.

## Security boundaries

- GitHub tokens and webhook secrets are used only in HTTPS request headers or
  request bodies and are never returned.
- GitLawb delegation output is represented by a short SHA-256 reference.
- GitLawb webhook creation is deliberately left out of process. Passing a
  webhook secret as a CLI argument can expose it through process listings.
- GitLawb nodes and GitHub webhook URLs must use HTTPS.
- Repository creation through this kit is private-only.
- CLI creation is write-free unless both `--live` and `--confirm-create` are
  supplied.
- Provider success does not authorize payment or mark a transaction complete.

See [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## License

MIT.
