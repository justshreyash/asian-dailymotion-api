import { defineEventHandler, getQuery, setResponseStatus } from 'h3';
import { getPaginatedTitles } from '../../../lib/db/queries';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized' };
  }

  try {
    const query = getQuery(event);
    const q = String(query.q || '');
    const status = String(query.status || '');
    const kind = String(query.kind || '');
    const page = parseInt(String(query.page || '1'), 10);
    const limit = parseInt(String(query.limit || '25'), 10);

    return await getPaginatedTitles({ q, status, kind, page, limit });
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
