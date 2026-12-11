import crypto from 'node:crypto';
import { type H3Event, getCookie, getHeader, setHeader } from 'h3';

export const SESSION_COOKIE_NAME = 'admin_session';

export function getSessionSignature(secret: string): string {
  return crypto.createHash('sha256').update(`dm_swarm_salt_${secret}`).digest('hex');
}

export function verifyAdminEvent(event: H3Event): boolean {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) {
    return true;
  }

  const authHeader = getHeader(event, 'authorization');
  if (authHeader) {
    if (authHeader === `Bearer ${adminSecret}` || authHeader === adminSecret) {
      return true;
    }
  }

  const sessionCookie = getCookie(event, SESSION_COOKIE_NAME);
  if (sessionCookie) {
    const expectedSig = getSessionSignature(adminSecret);
    if (sessionCookie === expectedSig) {
      return true;
    }
  }

  return false;
}

export function verifyAdminSecret(secret: string): boolean {
  const adminSecret = process.env.ADMIN_SECRET;
  if (!adminSecret) return true;
  if (!secret) return false;
  return secret.trim() === adminSecret.trim();
}

export function setNoStore(event: H3Event): void {
  setHeader(event, 'Cache-Control', 'no-store, no-cache, must-revalidate');
}
