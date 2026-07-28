import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { GitHubWorkspaceAdapter } from '../src/github.js';
import { GitLawbWorkspaceAdapter } from '../src/gitlawb.js';
import { slug } from '../src/shared.js';
import { assertFreshWebhookTimestamp, verifyGitHubWebhook } from '../src/webhooks.js';
import type { CommandRunOptions, CommandRunner } from '../src/types.js';

test('GitHub dry run is deterministic and performs no network calls', async () => {
  let calls = 0;
  const adapter = new GitHubWorkspaceAdapter({
    fetch: async () => {
      calls += 1;
      throw new Error('unexpected network call');
    },
  });
  const result = await adapter.provision({
    provider: 'github',
    mode: 'create',
    transactionId: 'order-123',
    title: 'Implement settlement verifier',
    dryRun: true,
  });
  assert.equal(result.status, 'DRY_RUN');
  assert.equal(result.repoName, 'tx-order-123-implement-settlement-verifier');
  assert.equal(calls, 0);
});

test('slug normalization handles long repeated separators in linear work', () => {
  const hostile = `${'-'.repeat(100_000)}safe-name${'-'.repeat(100_000)}`;
  assert.equal(slug(hostile), 'safe-name');
  assert.equal(slug('-'.repeat(200_000)), 'workspace');
});

test('GitHub live provisioning creates a private repository and collaborator', async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = new GitHubWorkspaceAdapter({
    token: 'test-token',
    owner: 'example-org',
    fetch: async (input, init) => {
      const url = input.toString();
      requests.push({ url, init });
      if (url.endsWith('/orgs/example-org/repos')) {
        return jsonResponse({
          name: 'tx-abc-build-indexer',
          owner: { login: 'example-org' },
          html_url: 'https://github.com/example-org/tx-abc-build-indexer',
          default_branch: 'main',
        });
      }
      return jsonResponse({});
    },
  });
  const result = await adapter.provision({
    provider: 'github',
    mode: 'create',
    transactionId: 'abc',
    title: 'Build indexer',
    participants: [{ login: 'reviewer', permission: 'push' }],
  });
  assert.equal(result.status, 'READY');
  assert.equal(requests.length, 2);
  assert.match(String(requests[0]?.init?.body), /"private":true/);
  assert.match(requests[1]?.url || '', /collaborators\/reviewer$/);
});

test('GitHub rejects non-private workspace creation before any network call', async () => {
  let calls = 0;
  const adapter = new GitHubWorkspaceAdapter({
    token: 'test-token',
    fetch: async () => {
      calls += 1;
      throw new Error('unexpected network call');
    },
  });
  await assert.rejects(
    adapter.provision({
      provider: 'github',
      mode: 'create',
      transactionId: 'abc',
      title: 'Build indexer',
      visibility: 'public',
    }),
    /private-only/,
  );
  assert.equal(calls, 0);
});

test('GitLawb dry run performs no command execution', async () => {
  const runner = new FakeRunner();
  const adapter = new GitLawbWorkspaceAdapter({ runner, nodeUrl: 'https://node.example.test' });
  const result = await adapter.provision({
    provider: 'gitlawb',
    mode: 'create',
    transactionId: 'tx-42',
    title: 'Build agent',
    dryRun: true,
  });
  assert.equal(result.status, 'DRY_RUN');
  assert.equal(runner.calls.length, 0);
});

test('GitLawb live provisioning redacts UCAN output', async () => {
  const runner = new FakeRunner();
  runner.output = 'sensitive-ucan-token';
  const adapter = new GitLawbWorkspaceAdapter({
    runner,
    nodeUrl: 'https://node.example.test',
    identityDir: '.transaction-workspace/test-identity',
  });
  const result = await adapter.provision({
    provider: 'gitlawb',
    mode: 'create',
    transactionId: 'tx-42',
    title: 'Build agent',
    actorDids: ['did:key:reviewer'],
  });
  assert.equal(result.status, 'READY');
  assert.equal(result.delegations.length, 1);
  assert.match(result.delegations[0]?.ref || '', /^ucan:[a-f0-9]{20}$/);
  assert.doesNotMatch(JSON.stringify(result), /sensitive-ucan-token/);
  assert.equal(runner.calls.some(call => call.args.includes('webhook')), false);
  assert.equal(runner.calls.some(call => call.args.includes('sensitive-ucan-token')), false);
});

test('GitLawb rejects non-HTTPS nodes', async () => {
  const adapter = new GitLawbWorkspaceAdapter({ nodeUrl: 'http://localhost:3000' });
  await assert.rejects(
    adapter.provision({
      provider: 'gitlawb',
      mode: 'create',
      transactionId: 'tx-42',
      title: 'Build agent',
    }),
    /must use HTTPS/,
  );
});

test('GitLawb rejects invalid actor DIDs before command execution', async () => {
  const runner = new FakeRunner();
  const adapter = new GitLawbWorkspaceAdapter({ runner, nodeUrl: 'https://node.example.test' });
  await assert.rejects(
    adapter.provision({
      provider: 'gitlawb',
      mode: 'create',
      transactionId: 'tx-42',
      title: 'Build agent',
      actorDids: ['not-a-did'],
    }),
    /public DID/,
  );
  assert.equal(runner.calls.length, 0);
});

test('webhook verification uses SHA-256 HMAC and enforces freshness', () => {
  const body = '{"event":"push"}';
  const secret = 'test-secret';
  const signature = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
  assert.equal(verifyGitHubWebhook(body, signature, secret), true);
  assert.equal(verifyGitHubWebhook(body, signature, 'wrong-secret'), false);
  assert.doesNotThrow(() => assertFreshWebhookTimestamp('2026-07-25T12:00:00Z', new Date('2026-07-25T12:04:00Z')));
  assert.throws(() => assertFreshWebhookTimestamp('2026-07-25T11:00:00Z', new Date('2026-07-25T12:00:00Z')), /replay window/);
});

class FakeRunner implements CommandRunner {
  readonly calls: Array<{ command: string; args: string[]; options?: CommandRunOptions }> = [];
  output = 'ok';

  async run(command: string, args: string[], options?: CommandRunOptions): Promise<string> {
    this.calls.push({ command, args, options });
    return this.output;
  }
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
