import { defineEventHandler, getQuery, readBody, setResponseStatus } from 'h3';
import { auditSiteCoverage, ingestMissingCoverageTitles } from '../../../lib/pipeline/coverage';
import { initSchema } from '../../../lib/db/schema';
import { verifyAdminEvent, setNoStore } from '../../utils/auth';

export default defineEventHandler(async (event) => {
  setNoStore(event);
  if (!verifyAdminEvent(event)) {
    setResponseStatus(event, 401);
    return { error: 'Unauthorized' };
  }

  try {
    await initSchema();

    if (event.method === 'GET') {
      const query = getQuery(event);
      const pages = Math.min(25, Math.max(1, parseInt(String(query.pages || '5'), 10)));
      return await auditSiteCoverage({ maxPagesPerCategory: pages });
    }

    if (event.method === 'POST') {
      const body = ((await readBody(event).catch(() => ({}))) || {}) as Record<string, any>;
      const pages = Math.min(25, Math.max(1, parseInt(String(body?.pages || '5'), 10)));
      const maxIngest = Math.min(100, Math.max(1, parseInt(String(body?.maxIngest || '25'), 10)));

      const report = await auditSiteCoverage({ maxPagesPerCategory: pages });
      const ingestResult = await ingestMissingCoverageTitles(report.missingTitles, { maxIngest });

      return {
        success: true,
        report: {
          totalUniqueOnSite: report.totalUniqueOnSite,
          alreadyInDb: report.alreadyInDb,
          missingCount: report.missingCount,
          categories: report.categories,
        },
        ingestResult,
      };
    }

    setResponseStatus(event, 405);
    return { error: `Method ${event.method} not allowed` };
  } catch (err) {
    setResponseStatus(event, 500);
    return { error: (err as Error).message };
  }
});
