export type WorkspaceProvider = 'github' | 'gitlawb';
export type WorkspaceMode = 'create' | 'link';

export interface WorkspaceParticipant {
  login?: string;
  permission?: 'pull' | 'triage' | 'push' | 'maintain' | 'admin';
  did?: string;
  role?: string;
}

export interface WorkspaceProvisionInput {
  transactionId: string;
  title: string;
  provider: WorkspaceProvider;
  mode: WorkspaceMode;
  repoOwner?: string;
  repoName?: string;
  repoUrl?: string;
  visibility?: 'private' | 'public' | 'internal';
  defaultBranch?: string;
  workBranch?: string;
  nodeUrl?: string;
  repoDid?: string;
  actorDids?: string[];
  participants?: WorkspaceParticipant[];
  dryRun?: boolean;
}

export interface WorkspaceReadiness {
  credentialsReady: boolean;
  delegationReady: boolean;
  nodeReady: boolean;
  webhookReady: boolean;
}

export interface DelegationReference {
  ref: string;
  audienceDid: string;
  resource: string;
  capabilities: string[];
  expiresAt: string;
}

export interface WorkspaceProvisionResult {
  status: 'READY' | 'DRY_RUN';
  provider: WorkspaceProvider;
  transactionId: string;
  providerWorkspaceId: string;
  repoOwner?: string;
  repoName?: string;
  repoUrl?: string;
  cloneUrl?: string;
  nodeUrl?: string;
  repoDid?: string;
  defaultBranch: string;
  workBranch: string;
  delegations: DelegationReference[];
  readiness: WorkspaceReadiness;
  warnings: string[];
}

export interface WorkspaceProviderProfile {
  provider: WorkspaceProvider;
  configured: boolean;
  webhookConfigured: boolean;
  warnings: string[];
}

export interface WorkspaceAdapter {
  readonly provider: WorkspaceProvider;
  provision(input: WorkspaceProvisionInput): Promise<WorkspaceProvisionResult>;
  profile(): Promise<WorkspaceProviderProfile>;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface CommandRunOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface CommandRunner {
  run(command: string, args: string[], options?: CommandRunOptions): Promise<string>;
}
