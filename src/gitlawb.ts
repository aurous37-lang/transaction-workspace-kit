import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  assertHttpsUrl,
  assertIdentifier,
  assertPublicDid,
  redactedReference,
  slug,
  transactionSuffix,
} from './shared.js';
import type {
  CommandRunner,
  WorkspaceAdapter,
  WorkspaceProviderProfile,
  WorkspaceProvisionInput,
  WorkspaceProvisionResult,
} from './types.js';

const execFileAsync = promisify(execFile);

export class ExecFileRunner implements CommandRunner {
  async run(command: string, args: string[], options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<string> {
    try {
      const result = await execFileAsync(command, args, {
        env: options.env,
        timeout: options.timeoutMs || 20_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      return `${result.stdout || ''}${result.stderr || ''}`.trim();
    } catch (error) {
      const details = error as { stdout?: string; stderr?: string; message?: string };
      const safeOutput = `${details.stdout || ''}\n${details.stderr || ''}`
        .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
        .replace(/secret[=:]\s*\S+/gi, 'secret=[redacted]')
        .trim()
        .slice(0, 800);
      throw new Error(safeOutput || details.message || 'GitLawb CLI command failed');
    }
  }
}

export interface GitLawbAdapterOptions {
  nodeUrl?: string;
  cliBin?: string;
  identityDir?: string;
  runner?: CommandRunner;
  delegationHours?: number;
}

export class GitLawbWorkspaceAdapter implements WorkspaceAdapter {
  readonly provider = 'gitlawb' as const;
  readonly #options: GitLawbAdapterOptions;
  readonly #runner: CommandRunner;

  constructor(options: GitLawbAdapterOptions = {}) {
    this.#options = options;
    this.#runner = options.runner || new ExecFileRunner();
  }

  async profile(): Promise<WorkspaceProviderProfile> {
    const warnings = [
      'GitLawb webhook installation is intentionally out of band so secrets never appear in process arguments.',
    ];
    return {
      provider: 'gitlawb',
      configured: Boolean(this.#options.nodeUrl),
      webhookConfigured: false,
      warnings,
    };
  }

  async provision(input: WorkspaceProvisionInput): Promise<WorkspaceProvisionResult> {
    if (input.provider !== 'gitlawb') throw new Error('GitLawb adapter received a non-GitLawb request');
    if (!input.transactionId.trim()) throw new Error('transactionId is required');
    if (!input.title.trim()) throw new Error('title is required');

    const nodeUrl = input.nodeUrl || this.#options.nodeUrl || 'https://node.gitlawb.com';
    assertHttpsUrl(nodeUrl, 'GitLawb node URL');
    const defaultBranch = input.defaultBranch || 'main';
    const workBranch = input.workBranch || `transaction/${transactionSuffix(input.transactionId)}`;
    const repoName = input.repoName || `tx-${transactionSuffix(input.transactionId)}-${slug(input.title, 36)}`;
    assertIdentifier(repoName, 'Repository name');
    const identityDir = path.resolve(this.#options.identityDir || '.transaction-workspace/gitlawb-identity');
    const warnings = [
      'Configure signed GitLawb webhooks out of band; this tool never passes webhook secrets through command-line arguments.',
    ];
    for (const actorDid of input.actorDids || []) assertPublicDid(actorDid);

    if (input.dryRun) {
      return this.#result(input, {
        repoName,
        repoDid: input.repoDid || `did:gitlawb:transaction:${transactionSuffix(input.transactionId)}`,
        nodeUrl,
        defaultBranch,
        workBranch,
        dryRun: true,
        delegations: [],
        warnings: ['Dry run: no identity, repository, or delegation changes were made.', ...warnings],
      });
    }

    if (input.mode === 'link') {
      const repoDid = input.repoDid || input.repoUrl;
      if (!repoDid) throw new Error('repoDid or repoUrl is required when linking a GitLawb workspace');
      return this.#result(input, {
        repoName,
        repoDid,
        nodeUrl,
        defaultBranch,
        workBranch,
        dryRun: false,
        delegations: [],
        warnings,
      });
    }

    await mkdir(identityDir, { recursive: true, mode: 0o700 });
    await this.#ensureIdentity(identityDir, nodeUrl);
    await this.#run([
      'repo',
      'create',
      repoName,
      '--description',
      `Transaction ${input.transactionId}: ${input.title}`.slice(0, 300),
      '--private',
      '--branch',
      defaultBranch,
      '--node',
      nodeUrl,
      '--dir',
      identityDir,
    ], nodeUrl);

    const hours = this.#options.delegationHours || 168;
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
    const delegations = [];
    for (const actorDid of input.actorDids || []) {
      const output = await this.#run([
        'ucan',
        'delegate',
        '--to',
        actorDid,
        '--cap',
        `gitlawb://repos/${repoName}`,
        '--can',
        'git/push,pr/open',
        '--expiry',
        String(hours),
        '--json',
        '--dir',
        identityDir,
      ], nodeUrl);
      delegations.push({
        ref: redactedReference('ucan', output),
        audienceDid: actorDid,
        resource: `gitlawb://repos/${repoName}`,
        capabilities: ['git/push', 'pr/open'],
        expiresAt,
      });
    }
    if (delegations.length === 0) warnings.push('No actor DID was supplied, so no UCAN delegation was created.');

    return this.#result(input, {
      repoName,
      repoDid: input.repoDid || repoName,
      nodeUrl,
      defaultBranch,
      workBranch,
      dryRun: false,
      delegations,
      warnings,
    });
  }

  async #ensureIdentity(identityDir: string, nodeUrl: string): Promise<void> {
    try {
      await this.#run(['identity', 'show', '--dir', identityDir], nodeUrl);
    } catch {
      await this.#run(['identity', 'new', '--dir', identityDir], nodeUrl);
      await this.#run(['identity', 'show', '--dir', identityDir], nodeUrl);
    }
  }

  #run(args: string[], nodeUrl: string): Promise<string> {
    return this.#runner.run(this.#options.cliBin || 'gl', args, {
      timeoutMs: 20_000,
      env: { ...process.env, GITLAWB_NODE: nodeUrl },
    });
  }

  #result(
    input: WorkspaceProvisionInput,
    value: {
      repoName: string;
      repoDid: string;
      nodeUrl: string;
      defaultBranch: string;
      workBranch: string;
      dryRun: boolean;
      delegations: WorkspaceProvisionResult['delegations'];
      warnings: string[];
    },
  ): WorkspaceProvisionResult {
    return {
      status: value.dryRun ? 'DRY_RUN' : 'READY',
      provider: 'gitlawb',
      transactionId: input.transactionId,
      providerWorkspaceId: value.repoDid,
      repoName: value.repoName,
      repoUrl: `gitlawb://${value.repoDid}`,
      cloneUrl: `gitlawb://${value.repoDid}`,
      nodeUrl: value.nodeUrl,
      repoDid: value.repoDid,
      defaultBranch: value.defaultBranch,
      workBranch: value.workBranch,
      delegations: value.delegations,
      readiness: {
        credentialsReady: true,
        delegationReady: value.delegations.length > 0,
        nodeReady: true,
        webhookReady: false,
      },
      warnings: value.warnings,
    };
  }
}
