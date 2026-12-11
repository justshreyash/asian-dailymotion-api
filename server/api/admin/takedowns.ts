import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3';
import {
  getPaginatedTakedowns,
  getAllDmAccounts,
  getStats,
  requeueTakedownVideo,
  requeueAllTakedowns,
  dismissTakedownVideo,
  resetAccountStrikes,
  quarantineDmAccount,
  reactivateDmAccount,
  blacklistTitle,
  unblacklistTitle,
} from '../../../lib/db/queries';
import { scanAllSwarmVideosHealth } from '../../../lib/dailymotion/health';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized: invalid or missing admin credentials' };
  }

  try {
    if (event.method === 'GET') {
      const query = getQuery(event);
      const page = parseInt(String(query.page || '1'), 10);
      const limit = parseInt(String(query.limit || '25'), 10);

      const [takedownsRes, rawAccounts, stats] = await Promise.all([
        getPaginatedTakedowns({ page, limit }),
        getAllDmAccounts(),
        getStats(),
      ]);

      const accounts = rawAccounts.map(acc => ({
        ...acc,
        api_secret: acc.api_secret ? '••••••••••••' : '',
        access_token: acc.access_token ? '••••••••••••' : null,
      }));

      return {
        takedowns: takedownsRes.takedowns,
        total: takedownsRes.total,
        page: takedownsRes.page,
        limit: takedownsRes.limit,
        totalPages: takedownsRes.totalPages,
        accounts,
        stats,
      };
    }

    if (event.method === 'POST') {
      const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
      const { action, videoId, accountId, titleId } = body || {};

      if (action === 'scan') {
        const result = await scanAllSwarmVideosHealth({ maxCheck: 300 });
        return { success: true, summary: result };
      }
      if (action === 'requeue' && videoId) {
        await requeueTakedownVideo(videoId);
        return { success: true, message: `Video #${videoId} requeued for re-upload with alternative clean release, and parent title unblocked.` };
      }
      if (action === 'requeue_all') {
        const count = await requeueAllTakedowns();
        return { success: true, count, message: `${count} takedown videos requeued for alternative release retry, and parent titles unblocked.` };
      }
      if (action === 'dismiss' && videoId) {
        await dismissTakedownVideo(videoId);
        return { success: true, message: `Video #${videoId} dismissed / archived.` };
      }
      if (action === 'reset_strikes' && accountId) {
        await resetAccountStrikes(accountId);
        return { success: true, message: `Account #${accountId} strikes reset to 0 and node reactivated.` };
      }
      if (action === 'quarantine_account' && accountId) {
        await quarantineDmAccount(accountId);
        return { success: true, message: `Account #${accountId} quarantined.` };
      }
      if (action === 'reactivate_account' && accountId) {
        await reactivateDmAccount(accountId);
        return { success: true, message: `Account #${accountId} reactivated.` };
      }
      if (action === 'blacklist_title' && titleId) {
        await blacklistTitle(titleId);
        return { success: true, message: `Title #${titleId} has been blacklisted. All future episode uploads are halted.` };
      }
      if (action === 'unblacklist_title' && titleId) {
        await unblacklistTitle(titleId);
        return { success: true, message: `Title #${titleId} has been unblacklisted and restored to discovered.` };
      }

      setResponseStatus(event, 400);
      return { error: `Unknown action: ${action}` };
    }

    setResponseStatus(event, 405);
    return { error: `Method ${event.method} not allowed` };
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
