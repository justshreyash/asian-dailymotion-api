import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3';
import { getAllDmAccounts, addDmAccount, toggleDmAccountActive, deleteDmAccount, resetHoldVideos } from '../../../lib/db/queries';
import { dbRun } from '../../../lib/db/client';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized: invalid or missing admin credentials' };
  }

  const method = event.method;

  try {
    if (method === 'GET') {
      const rawAccounts = await getAllDmAccounts();
      const accounts = rawAccounts.map(acc => ({
        ...acc,
        api_secret: acc.api_secret ? '••••••••••••' : '',
        access_token: acc.access_token ? '••••••••••••' : null,
      }));
      return { accounts };
    }

    if (method === 'POST') {
      const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
      const { label, apiKey, apiSecret } = body || {};
      if (!label || !apiKey || !apiSecret) {
        setResponseStatus(event, 400);
        return { error: 'Missing required fields (label, apiKey, apiSecret)' };
      }
      const account = await addDmAccount({
        label: String(label).trim(),
        apiKey: String(apiKey).trim(),
        apiSecret: String(apiSecret).trim(),
      });
      return {
        success: true,
        account: account ? { ...account, api_secret: '••••••••••••', access_token: null } : null,
      };
    }

    if (method === 'PATCH') {
      const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
      const { id, isActive } = body || {};
      if (id == null || typeof isActive !== 'boolean') {
        setResponseStatus(event, 400);
        return { error: 'Invalid parameters (id and isActive required)' };
      }
      await toggleDmAccountActive(id, isActive);
      return { success: true, message: `Account #${id} set to ${isActive ? 'active' : 'inactive'}` };
    }

    if (method === 'PUT') {
      await dbRun("UPDATE dm_accounts SET is_active = 1 WHERE status = 'active'");
      const resetCount = await resetHoldVideos();
      return { success: true, message: `All healthy swarm drives activated and ${resetCount} hold videos released.` };
    }

    if (method === 'DELETE') {
      const query = getQuery(event);
      const id = parseInt(String(query.id || ''), 10);
      if (isNaN(id)) {
        setResponseStatus(event, 400);
        return { error: 'Invalid ID' };
      }
      await deleteDmAccount(id);
      return { success: true, message: `Account #${id} deleted` };
    }

    setResponseStatus(event, 405);
    return { error: `Method ${method} not allowed` };
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
