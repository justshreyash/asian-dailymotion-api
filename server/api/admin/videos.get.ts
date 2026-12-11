import { defineEventHandler, getQuery, setResponseStatus } from 'h3';
import { getPaginatedVideos } from '../../../lib/db/queries';
import { TurbovioClient } from '../../../lib/turbovio/client';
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
    const onlyUploaded = String(query.onlyUploaded || '') === 'true';
    const page = parseInt(String(query.page || '1'), 10);
    const limit = parseInt(String(query.limit || '25'), 10);

    const result = await getPaginatedVideos({ q, status, kind, onlyUploaded, page, limit });

    // Enrich Turbovio rows with live core_state (preparing/encoding/ready) when API key is configured
    const hasTurbovio = Boolean(process.env.TURBOVIO_API || process.env.TURBOVIO_API_KEY);
    if (hasTurbovio) {
      const turbovioRows = result.videos.filter(
        v => v.dm_video_id && (v.provider === 'turbovio' || v.dm_video_url?.includes('turbovio.com') || v.embed_url?.includes('turbovio.com'))
      );
      if (turbovioRows.length > 0) {
        try {
          const client = new TurbovioClient();
          await Promise.all(
            turbovioRows.map(async (v: any) => {
              try {
                const info = await Promise.race([
                  client.getFileInfo(v.dm_video_id!),
                  new Promise<null>(resolve => setTimeout(() => resolve(null), 2500)),
                ]);
                if (info) {
                  v.turbovio_state = info.core_state || info.status || null;
                }
              } catch {
                // Non-fatal
              }
            })
          );
        } catch {
          // Non-fatal
        }
      }
    }

    return result;
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
