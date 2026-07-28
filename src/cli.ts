#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { GitHubWorkspaceAdapter } from './github.js';
import { GitLawbWorkspaceAdapter } from './gitlawb.js';
import type { WorkspaceParticipant, WorkspaceProvider, WorkspaceProvisionInput } from './types.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    provider: { type: 'string' },
    'transaction-id': { type: 'string' },
    title: { type: 'string' },
    mode: { type: 'string', default: 'create' },
    owner: { type: 'string' },
    name: { type: 'string' },
    url: { type: 'string' },
    visibility: { type: 'string', default: 'private' },
    'default-branch': { type: 'string', default: 'main' },
    'work-branch': { type: 'string' },
    'node-url': { type: 'string' },
    'repo-did': { type: 'string' },
    collaborator: { type: 'string', multiple: true },
    'actor-did': { type: 'string', multiple: true },
    'dry-run': { type: 'boolean', default: false },
    live: { type: 'boolean', default: false },
    'confirm-create': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const command = positionals[0] || 'help';
if (values.help || command === 'help') {
  printHelp();
  process.exit(0);
}

const github = new GitHubWorkspaceAdapter({
  token: process.env.GITHUB_TOKEN,
  owner: process.env.GITHUB_OWNER,
  apiBase: process.env.GITHUB_API_BASE,
  webhookUrl: process.env.GITHUB_WEBHOOK_URL,
  webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
});
const gitlawb = new GitLawbWorkspaceAdapter({
  nodeUrl: process.env.GITLAWB_NODE_URL,
  cliBin: process.env.GITLAWB_CLI_BIN,
  identityDir: process.env.GITLAWB_IDENTITY_DIR,
});

if (command === 'profiles') {
  console.log(JSON.stringify(await Promise.all([github.profile(), gitlawb.profile()]), null, 2));
  process.exit(0);
}

if (command !== 'provision') throw new Error(`Unknown command: ${command}`);
const provider = requiredProvider(values.provider);
const mode = values.mode === 'link' ? 'link' : 'create';
const dryRun = executionMode({
  live: values.live,
  confirmCreate: values['confirm-create'],
  explicitDryRun: values['dry-run'],
  mode,
});
const input: WorkspaceProvisionInput = {
  provider,
  transactionId: required(values['transaction-id'], '--transaction-id'),
  title: required(values.title, '--title'),
  mode,
  repoOwner: values.owner,
  repoName: values.name,
  repoUrl: values.url,
  visibility: visibility(values.visibility),
  defaultBranch: values['default-branch'],
  workBranch: values['work-branch'],
  nodeUrl: values['node-url'],
  repoDid: values['repo-did'],
  actorDids: values['actor-did'],
  participants: collaborators(values.collaborator),
  dryRun,
};

const adapter = provider === 'github' ? github : gitlawb;
console.log(JSON.stringify(await adapter.provision(input), null, 2));

function required(value: string | undefined, flag: string): string {
  if (!value?.trim()) throw new Error(`${flag} is required`);
  return value.trim();
}

function requiredProvider(value: string | undefined): WorkspaceProvider {
  if (value === 'github' || value === 'gitlawb') return value;
  throw new Error('--provider must be github or gitlawb');
}

function visibility(value: string | undefined): 'private' | 'public' | 'internal' {
  if (!value || value === 'private') return 'private';
  throw new Error('Transaction workspace creation is private-only');
}

function executionMode(input: {
  live: boolean;
  confirmCreate: boolean;
  explicitDryRun: boolean;
  mode: 'create' | 'link';
}): boolean {
  if (input.live && input.explicitDryRun) {
    throw new Error('--live cannot be combined with --dry-run');
  }
  if (input.confirmCreate && !input.live) {
    throw new Error('--confirm-create is valid only with --live');
  }
  if (input.mode === 'create' && input.live && !input.confirmCreate) {
    throw new Error('Live creation requires --confirm-create');
  }
  return !input.live || input.explicitDryRun;
}

function collaborators(values: string[] | undefined): WorkspaceParticipant[] {
  return (values || []).map(value => {
    const [login, permission] = value.split(':', 2);
    if (!login) throw new Error('--collaborator requires login[:permission]');
    return {
      login,
      permission: isPermission(permission) ? permission : 'push',
    };
  });
}

function isPermission(value: string | undefined): value is WorkspaceParticipant['permission'] & string {
  return ['pull', 'triage', 'push', 'maintain', 'admin'].includes(value || '');
}

function printHelp(): void {
  console.log(`transaction-workspace

Commands:
  profiles
  provision --provider github|gitlawb --transaction-id ID --title TITLE [options]

Options:
  --mode create|link
  --owner OWNER
  --name NAME
  --url URL
  --visibility private|public|internal
  --default-branch BRANCH
  --work-branch BRANCH
  --node-url URL
  --repo-did DID
  --collaborator login[:permission]  (repeatable)
  --actor-did DID                    (repeatable)
  --live
  --confirm-create                   required for live creation
  --dry-run                          explicit preview (preview is the default)
`);
}
