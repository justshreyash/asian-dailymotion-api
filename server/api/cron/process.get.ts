import { defineEventHandler, getHeader, getQuery, setResponseStatus } from 'h3';
import { runDiscovery } from '../../../lib/pipeline/discover';
import { runTmdbResolution, syncAiringSeriesDetails } from '../../../lib/pipeline/resolve-tmdb';
import { runUploads } from '../../../lib/pipeline/upload';
import { initSchema } from '../../../lib/db/schema';

async function executePipelineJob() {
  try {
    await initSchema();
    console.log('\n=======================================');
    console.log('🕒 NITRO PIPELINE BATCH EXECUTION STARTED');
    console.log('=======================================');

    const { scanAllSwarmVideosHealth } = await import('../../../lib/dailymotion/health');
    await scanAllSwarmVideosHealth({ maxCheck: 100 });

    await runDiscovery(1);
    await runTmdbResolution();
    await syncAiringSeriesDetails();
    await runUploads();

    // Once per day automatic Turbovio fallback retry for non-Dailymotion videos
    if (process.env.TURBOVIO_API || process.env.TURBOVIO_API_KEY) {
      try {
        const { dbGet, dbRun } = await import('../../../lib/db/client');
        const today = new Date().toISOString().slice(0, 10);
        const alreadyRan = await dbGet<{ id: number }>(
          "SELECT id FROM jobs WHERE type = 'turbovio_daily_retry' AND DATE(created_at) = ?",
          [today]
        );
        if (!alreadyRan) {
          const { uploadEligibleToTurbovio } = await import('../../../lib/pipeline/turbovio-upload');
          const tvRes = await uploadEligibleToTurbovio({ limit: 5 });
          await dbRun(
            "INSERT INTO jobs (type, status, result, started_at, completed_at) VALUES ('turbovio_daily_retry', 'completed', ?, datetime('now'), datetime('now'))",
            [JSON.stringify({ uploaded: tvRes.uploaded, failed: tvRes.failed, totalDurationText: tvRes.totalDurationText })]
          );
          console.log(`🔄 Daily Turbovio auto-retry complete (${tvRes.uploaded} uploaded, ${tvRes.failed} failed in ${tvRes.totalDurationText}).`);
        }
      } catch (tvErr) {
        console.warn('Daily Turbovio auto-retry error:', (tvErr as Error).message);
      }
    }

    console.log('\n=======================================');
    console.log('✅ NITRO PIPELINE BATCH EXECUTION COMPLETED');
    console.log('=======================================');
  } catch (err) {
    console.error('Pipeline batch execution failed:', err);
  }
}

export default defineEventHandler(async (event) => {
  const authHeader = getHeader(event, 'authorization');
  const query = getQuery(event);
  const keyParam = query.key as string | undefined;
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret) {
    const isAuthorized = authHeader === `Bearer ${cronSecret}` || keyParam === cronSecret;
    if (!isAuthorized) {
      setResponseStatus(event, 401);
      return { error: 'Unauthorized: invalid or missing CRON_SECRET' };
    }
  }

  const shouldWaitSync = query.sync === '1' || query.wait === 'true';

  if (shouldWaitSync) {
    await executePipelineJob();
    return { success: true, mode: 'synchronous' };
  }

  if (typeof event.waitUntil === 'function') {
    event.waitUntil(executePipelineJob());
  } else {
    void executePipelineJob();
  }

  return {
    success: true,
    status: 'dispatched',
    message: 'Pipeline batch execution triggered in background via Nitro waitUntil.',
    timestamp: new Date().toISOString(),
  };
});
