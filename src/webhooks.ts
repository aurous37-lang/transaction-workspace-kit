import crypto from 'node:crypto';

export function verifyHmacSha256(
  body: string | Uint8Array,
  receivedSignature: string | undefined,
  secret: string,
): boolean {
  if (!receivedSignature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('hex');
  const received = receivedSignature.replace(/^sha256=/i, '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'));
}

export function verifyGitHubWebhook(
  body: string | Uint8Array,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  return verifyHmacSha256(body, signatureHeader, secret);
}

export function verifyGitLawbWebhook(
  body: string | Uint8Array,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  return verifyHmacSha256(body, signatureHeader, secret);
}

export function assertFreshWebhookTimestamp(
  timestamp: string | undefined,
  now = new Date(),
  toleranceSeconds = 300,
): void {
  if (!timestamp) throw new Error('Webhook timestamp is required');
  const observed = Date.parse(timestamp);
  if (!Number.isFinite(observed)) throw new Error('Webhook timestamp is invalid');
  const skew = Math.abs(now.getTime() - observed) / 1000;
  if (skew > toleranceSeconds) throw new Error('Webhook timestamp is outside the replay window');
}
