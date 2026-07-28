import crypto from 'node:crypto';

export function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

export function slug(value: string, maxLength = 64): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const result = trimHyphens(normalized, maxLength);
  return result || 'workspace';
}

function trimHyphens(value: string, maxLength: number): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 45) start += 1;

  let end = Math.min(value.length, start + Math.max(0, maxLength));
  while (end > start && value.charCodeAt(end - 1) === 45) end -= 1;

  return value.slice(start, end);
}

export function assertIdentifier(value: string, label: string): void {
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(value)) {
    throw new Error(`${label} must contain only letters, numbers, dot, underscore, or hyphen`);
  }
}

export function assertPublicDid(value: string): void {
  if (!/^did:[a-z0-9]+:[^\s\0\r\n]{1,180}$/i.test(value)) {
    throw new Error('Actor DID must be a public DID identifier');
  }
}

export function redactedReference(prefix: string, value: unknown): string {
  const digest = crypto
    .createHash('sha256')
    .update(JSON.stringify(value ?? ''))
    .digest('hex')
    .slice(0, 20);
  return `${prefix}:${digest}`;
}

export function transactionSuffix(transactionId: string): string {
  return slug(transactionId, 16);
}

export function parseGitHubUrl(value?: string): { owner?: string; name?: string } {
  if (!value) return {};
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('GitHub repository URL must be a valid HTTPS URL');
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') {
    throw new Error('GitHub repository URL must use https://github.com');
  }
  const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('GitHub repository URL must contain an owner and repository');
  }
  return { owner: parts[0], name: parts[1].replace(/\.git$/i, '') };
}

export function assertHttpsUrl(value: string, label: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error(`${label} must use HTTPS`);
  return url;
}
