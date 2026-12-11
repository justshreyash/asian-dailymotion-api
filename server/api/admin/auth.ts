import { defineEventHandler, readBody, setCookie, setResponseStatus } from 'h3';
import { verifyAdminEvent, getSessionSignature, SESSION_COOKIE_NAME, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  const method = event.method;

  if (method === 'GET') {
    const adminSecret = process.env.ADMIN_SECRET;
    return {
      authenticated: verifyAdminEvent(event),
      isConfigured: Boolean(adminSecret && adminSecret.trim().length > 0),
    };
  }

  if (method === 'POST') {
    const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
    const secret = body?.secret;
    const adminSecret = process.env.ADMIN_SECRET;

    if (!adminSecret) {
      return { success: true, message: 'No ADMIN_SECRET configured; allowed in dev mode.' };
    }

    if (!secret || String(secret).trim() !== adminSecret.trim()) {
      setResponseStatus(event, 401);
      return { error: 'Invalid admin secret key.' };
    }

    const sessionSig = getSessionSignature(adminSecret);
    setCookie(event, SESSION_COOKIE_NAME, sessionSig, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });

    return { success: true, message: 'Authentication successful.' };
  }

  if (method === 'DELETE') {
    setCookie(event, SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return { success: true, message: 'Logged out successfully.' };
  }

  setResponseStatus(event, 405);
  return { error: `Method ${method} not allowed` };
});
