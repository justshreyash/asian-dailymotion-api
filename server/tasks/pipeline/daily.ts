import { defineTask } from 'nitropack/runtime';
import { initSchema } from '../../../lib/db/schema';
import { runDiscovery } from '../../../lib/pipeline/discover';
import { runTmdbResolution, syncAiringSeriesDetails } from '../../../lib/pipeline/resolve-tmdb';
import { runUploads } from '../../../lib/pipeline/upload';
import { scanAllSwarmVideosHealth } from '../../../lib/dailymotion/health';
import { uploadEligibleToTurbovio } from '../../../lib/pipeline/turbovio-upload';

export default defineTask({
  meta: {
    name: 'pipeline:daily',
    description: 'Daily automated health scan, discovery, TMDB sync, Dailymotion uploads, and Turbovio fallback retry',
  },
  async run() {
    await initSchema();
    await scanAllSwarmVideosHealth({ maxCheck: 100 });
    await runDiscovery(1);
    await runTmdbResolution();
    await syncAiringSeriesDetails();
    await runUploads();

    if (process.env.TURBOVIO_API || process.env.TURBOVIO_API_KEY) {
      await uploadEligibleToTurbovio({ limit: 5 });
    }

    return { result: 'ok' };
  },
});
