import { defineEventHandler, setResponseStatus } from 'h3';
import { getStats, getAllDmAccounts } from '../../../lib/db/queries';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized' };
  }

  try {
    const [stats, rawAccounts] = await Promise.all([
      getStats(),
      getAllDmAccounts(),
    ]);

    const accounts = rawAccounts.map(acc => ({
      ...acc,
      api_secret: acc.api_secret ? '••••••••••••' : '',
      access_token: acc.access_token ? '••••••••••••' : null,
    }));

    return {
      stats,
      accounts,
      serverTime: new Date().toISOString(),
    };
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
