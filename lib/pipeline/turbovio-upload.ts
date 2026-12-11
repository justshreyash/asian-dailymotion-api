/**
 * Turbovio Fallback Pipeline
 *
 * Strictly processes ONLY videos that cannot go to Dailymotion:
 * - Parent title is blacklisted (copyright/DMCA)
 * - Video had a Dailymotion takedown or permanent failure
 * - Video had a Dailymotion encoding error or exceeded Dailymotion size limits
 */

import { FourKHdHubClient } from '../scraper/client';
import { parseReleases, parseAllReleases } from '../scraper/parser';
import { selectBestReleases } from '../utils/release-picker';
import { formatDmTitle } from '../utils/title-format';
import { TurbovioClient } from '../turbovio/client';
import {
  getTurbovioEligibleVideos,
  getTitleByTmdbId,
  updateTurbovioVideoUpload,
  type VideoRow,
} from '../db/queries';

export interface TurbovioUploadOptions {
  limit?: number;
  videoIds?: number[];
  dryRun?: boolean;
}

export async function uploadEligibleToTurbovio(options: TurbovioUploadOptions = {}) {
  const turbovio = new TurbovioClient();
  const scraper = new FourKHdHubClient();

  let videos = await getTurbovioEligibleVideos();

  if (options.videoIds && options.videoIds.length > 0) {
    const idSet = new Set(options.videoIds);
    videos = videos.filter(v => idSet.has(v.id));
  }

  if (options.limit && options.limit > 0) {
    videos = videos.slice(0, options.limit);
  }

  console.log(`\n🚀 Turbovio Fallback Pipeline: ${videos.length} non-Dailymotion videos eligible.`);

  let uploadedCount = 0;
  let failedCount = 0;
  const details: Array<{ id: number; title: string; status: string; playCode?: string; error?: string }> = [];

  for (const video of videos) {
    const label = formatDmTitle(video.tmdb_id, video.is_movie === 1, video.season ?? undefined, video.episode ?? undefined);
    try {
      const titleRow = await getTitleByTmdbId(video.tmdb_id);
      if (!titleRow) {
        failedCount++;
        details.push({ id: video.id, title: label, status: 'failed', error: 'Parent title not found' });
        continue;
      }

      const html = await scraper.fetchRawHtml(titleRow.slug);
      const releases =
        video.is_movie === 1 || video.season == null || video.episode == null
          ? parseAllReleases(html)
          : parseReleases(html, video.season, video.episode);
      if (releases.length === 0) {
        failedCount++;
        details.push({ id: video.id, title: label, status: 'failed', error: 'No source releases found on 4KHDHub' });
        continue;
      }

      const bestReleases = selectBestReleases(releases);
      let directUrl = '';
      let chosenRes = video.resolution || '1080p';

      for (const rel of bestReleases) {
        try {
          const streamInfo = await scraper.resolveRelease(rel);
          directUrl = streamInfo.url;
          chosenRes = rel.resolution || chosenRes;
          break;
        } catch {
          // Try next release mirror
        }
      }

      if (!directUrl) {
        failedCount++;
        details.push({ id: video.id, title: label, status: 'failed', error: 'Could not resolve any direct stream URL' });
        continue;
      }

      if (options.dryRun) {
        details.push({ id: video.id, title: label, status: 'dry_run' });
        continue;
      }

      const uploadRes = await turbovio.uploadByRemoteUrl(directUrl, {
        title: `${titleRow.title} (${label})`,
      });

      if (!uploadRes.success || !uploadRes.playCode) {
        failedCount++;
        details.push({ id: video.id, title: label, status: 'failed', error: uploadRes.error });
        continue;
      }

      await updateTurbovioVideoUpload(video.id, {
        playCode: uploadRes.playCode,
        embedUrl: uploadRes.embedUrl!,
        sourceUrl: directUrl,
        resolution: chosenRes,
      });

      uploadedCount++;
      details.push({ id: video.id, title: label, status: 'uploaded', playCode: uploadRes.playCode });
    } catch (err) {
      failedCount++;
      details.push({ id: video.id, title: label, status: 'failed', error: (err as Error).message });
    }
  }

  return {
    eligible: videos.length,
    uploaded: uploadedCount,
    failed: failedCount,
    details,
  };
}
