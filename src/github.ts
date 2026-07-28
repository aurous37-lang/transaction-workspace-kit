import {
  assertIdentifier,
  parseGitHubUrl,
  slug,
  transactionSuffix,
  withoutTrailingSlash,
} from './shared.js';
import type {
  FetchLike,
  WorkspaceAdapter,
  WorkspaceProviderProfile,
  WorkspaceProvisionInput,
  WorkspaceProvisionResult,
} from './types.js';

export interface GitHubAdapterOptions {
  token?: string;
  owner?: string;
  apiBase?: string;
  apiVersion?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  fetch?: FetchLike;
  reuseExisting?: boolean;
}

export class GitHubWorkspaceAdapter implements WorkspaceAdapter {
  readonly provider = 'github' as const;
  readonly #options: GitHubAdapterOptions;
  readonly #fetch: FetchLike;

  constructor(options: GitHubAdapterOptions = {}) {
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async profile(): Promise<WorkspaceProviderProfile> {
    const warnings: string[] = [];
    if (!this.#options.token) warnings.push('A GitHub token is required for live provisioning.');
    if (Boolean(this.#options.webhookUrl) !== Boolean(this.#options.webhookSecret)) {
      warnings.push('Both webhookUrl and webhookSecret are required to install a signed webhook.');
    }
    return {
      provider: 'github',
      configured: Boolean(this.#options.token),
      webhookConfigured: Boolean(this.#options.webhookUrl && this.#options.webhookSecret),
      warnings,
    };
  }

  async provision(input: WorkspaceProvisionInput): Promise<WorkspaceProvisionResult> {
    if (input.provider !== 'github') throw new Error('GitHub adapter received a non-GitHub request');
    if (!input.transactionId.trim()) throw new Error('transactionId is required');
    if (!input.title.trim()) throw new Error('title is required');
    if (input.mode === 'create' && input.visibility && input.visibility !== 'private') {
      throw new Error('Transaction workspace creation is private-only');
    }

    const parsed = parseGitHubUrl(input.repoUrl);
    const defaultBranch = input.defaultBranch || 'main';
    const workBranch = input.workBranch || `transaction/${transactionSuffix(input.transactionId)}`;
    const requestedName = input.repoName || parsed.name || `tx-${transactionSuffix(input.transactionId)}-${slug(input.title, 36)}`;
    assertIdentifier(requestedName, 'Repository name');

    if (input.dryRun) {
      const owner = input.repoOwner || parsed.owner || this.#options.owner || 'authenticated-user';
      return this.#result(input, {
        owner,
        name: requestedName,
        repoUrl: input.repoUrl || `https://github.com/${owner}/${requestedName}`,
        defaultBranch,
        workBranch,
        dryRun: true,
        warnings: ['Dry run: no repository, collaborator, or webhook changes were made.'],
      });
    }

    if (!this.#options.token) throw new Error('GitHub token is required for live provisioning');

    const owner = input.repoOwner || parsed.owner || this.#options.owner || await this.#authenticatedOwner();
    assertIdentifier(owner, 'Repository owner');

    let repo: Record<string, any>;
    if (input.mode === 'link') {
      repo = await this.#request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(requestedName)}`);
    } else {
      repo = await this.#createOrReuse(input, owner, requestedName);
    }

    const actualOwner = String(repo.owner?.login || owner);
    const actualName = String(repo.name || requestedName);
    const warnings: string[] = [];

    for (const participant of input.participants || []) {
      if (!participant.login) continue;
      assertIdentifier(participant.login, 'Collaborator login');
      try {
        await this.#request(
          `/repos/${encodeURIComponent(actualOwner)}/${encodeURIComponent(actualName)}/collaborators/${encodeURIComponent(participant.login)}`,
          {
            method: 'PUT',
            body: JSON.stringify({ permission: participant.permission || 'push' }),
          },
        );
      } catch (error) {
        warnings.push(`Collaborator invitation for ${participant.login} was deferred: ${errorMessage(error)}`);
      }
    }

    const webhookReady = await this.#installWebhook(actualOwner, actualName, warnings);
    return this.#result(input, {
      owner: actualOwner,
      name: actualName,
      repoUrl: String(repo.html_url || `https://github.com/${actualOwner}/${actualName}`),
      defaultBranch: String(repo.default_branch || defaultBranch),
      workBranch,
      dryRun: false,
      webhookReady,
      warnings,
    });
  }

  async #createOrReuse(
    input: WorkspaceProvisionInput,
    owner: string,
    name: string,
  ): Promise<Record<string, any>> {
    const path = this.#options.owner
      ? `/orgs/${encodeURIComponent(owner)}/repos`
      : '/user/repos';
    try {
      return await this.#request(path, {
        method: 'POST',
        body: JSON.stringify({
          name,
          private: true,
          visibility: 'private',
          auto_init: true,
          description: `Transaction workspace ${input.transactionId}: ${input.title}`.slice(0, 350),
        }),
      });
    } catch (error) {
      if (!this.#options.reuseExisting || statusCode(error) !== 422) throw error;
      return this.#request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    }
  }

  async #authenticatedOwner(): Promise<string> {
    const user = await this.#request('/user');
    const login = typeof user.login === 'string' ? user.login.trim() : '';
    if (!login) throw new Error('GitHub did not return an authenticated owner');
    return login;
  }

  async #installWebhook(owner: string, name: string, warnings: string[]): Promise<boolean> {
    if (!this.#options.webhookUrl && !this.#options.webhookSecret) return false;
    if (!this.#options.webhookUrl || !this.#options.webhookSecret) {
      warnings.push('Signed GitHub webhook installation skipped because its URL or secret is missing.');
      return false;
    }
    const url = new URL(this.#options.webhookUrl);
    if (url.protocol !== 'https:') throw new Error('GitHub webhook URL must use HTTPS');

    await this.#request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/hooks`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'web',
        active: true,
        events: ['push', 'pull_request', 'pull_request_review', 'check_suite', 'workflow_run'],
        config: {
          url: url.toString(),
          content_type: 'json',
          secret: this.#options.webhookSecret,
          insecure_ssl: '0',
        },
      }),
    });
    return true;
  }

  async #request(path: string, init: RequestInit = {}): Promise<any> {
    const response = await this.#fetch(
      `${withoutTrailingSlash(this.#options.apiBase || 'https://api.github.com')}${path}`,
      {
        ...init,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.#options.token}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': this.#options.apiVersion || '2022-11-28',
          ...(init.headers || {}),
        },
      },
    );
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok) {
      const error = new Error(typeof data.message === 'string' ? data.message : `GitHub request failed with ${response.status}`);
      Object.assign(error, { statusCode: response.status });
      throw error;
    }
    return data;
  }

  #result(
    input: WorkspaceProvisionInput,
    value: {
      owner: string;
      name: string;
      repoUrl: string;
      defaultBranch: string;
      workBranch: string;
      dryRun: boolean;
      webhookReady?: boolean;
      warnings: string[];
    },
  ): WorkspaceProvisionResult {
    return {
      status: value.dryRun ? 'DRY_RUN' : 'READY',
      provider: 'github',
      transactionId: input.transactionId,
      providerWorkspaceId: `${value.owner}/${value.name}`,
      repoOwner: value.owner,
      repoName: value.name,
      repoUrl: value.repoUrl,
      cloneUrl: `${value.repoUrl}.git`,
      defaultBranch: value.defaultBranch,
      workBranch: value.workBranch,
      delegations: [],
      readiness: {
        credentialsReady: Boolean(this.#options.token),
        delegationReady: true,
        nodeReady: true,
        webhookReady: Boolean(value.webhookReady),
      },
      warnings: value.warnings,
    };
  }
}

function statusCode(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'statusCode' in error
    ? Number((error as { statusCode: unknown }).statusCode)
    : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown provider error';
}
