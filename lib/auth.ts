import crypto from 'node:crypto';

const SESSION_COOKIE_NAME = 'admin_session';

export function getSessionSignature(secret: string): string {
  return crypto.createHash('sha256').update(`dm_swarm_salt_${secret}`).digest('hex');
}

export function verifyAdminSecret(secret: string): boolean {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) return true;
  if (!secret) return false;
  return secret.trim() === adminSecret.trim();
}

export { SESSION_COOKIE_NAME };
