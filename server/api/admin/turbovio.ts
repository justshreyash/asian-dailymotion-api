import { defineEventHandler, readBody, setResponseStatus } from 'h3';
import { uploadEligibleToTurbovio } from '../../../lib/pipeline/turbovio-upload';
import { TurbovioClient } from '../../../lib/turbovio/client';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized' };
  }

  try {
    if (event.method === 'GET') {
      const turbovio = new TurbovioClient();
      const files = await turbovio.listFiles(1, 10);
      return {
        status: 'ok',
        folder: turbovio.getFolder(),
        totalFiles: files.total,
        recentFiles: files.items,
      };
    }

    if (event.method === 'POST') {
      const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
      const limit = body?.limit ? parseInt(String(body.limit), 10) : (body?.all ? undefined : 1);
      const videoIds = Array.isArray(body?.videoIds) ? body.videoIds : undefined;

      const result = await uploadEligibleToTurbovio({ limit, videoIds });
      return {
        status: 'success',
        result,
      };
    }

    setResponseStatus(event, 405);
    return { error: `Method ${event.method} not allowed` };
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
