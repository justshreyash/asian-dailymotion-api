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
import { dbRun } from '../db/client';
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

  const batchStart = Date.now();
  let uploadedCount = 0;
  let failedCount = 0;
  const details: Array<{
    id: number;
    title: string;
    status: string;
    playCode?: string;
    error?: string;
    durationMs: number;
    durationText: string;
  }> = [];

  const formatDuration = (ms: number) =>
    ms >= 60000 ? `${Math.floor(ms / 60000)}m ${((ms % 60000) / 1000).toFixed(1)}s` : `${(ms / 1000).toFixed(1)}s`;

  const recordAttemptError = async (videoId: number, message: string) => {
    await dbRun(
      "UPDATE videos SET error_message = ?, updated_at = datetime('now') WHERE id = ?",
      [message, videoId]
    ).catch(() => {});
  };

  for (const video of videos) {
    const itemStart = Date.now();
    const label = formatDmTitle(video.tmdb_id, video.is_movie === 1, video.season ?? undefined, video.episode ?? undefined);
    try {
      const titleRow = await getTitleByTmdbId(video.tmdb_id);
      if (!titleRow) {
        failedCount++;
        const durationMs = Date.now() - itemStart;
        details.push({ id: video.id, title: label, status: 'failed', error: 'Parent title not found', durationMs, durationText: formatDuration(durationMs) });
        continue;
      }

      let directUrl = '';
      let chosenRes = video.resolution || '1080p';

      // Fast path: reuse existing direct source_url if still reachable (avoids slow HubCloud re-scrape on Vercel)
      if (video.source_url && video.source_url.startsWith('http')) {
        try {
          const probe = await fetch(video.source_url, {
            method: 'GET',
            headers: { Range: 'bytes=0-100' },
            signal: AbortSignal.timeout(6000),
          });
          if (probe.ok || probe.status === 206) {
            directUrl = video.source_url;
          }
        } catch {
          // Existing source_url expired or unreachable; fall back to scraping 4KHDHub
        }
      }

      if (!directUrl) {
        const html = await scraper.fetchRawHtml(titleRow.slug);
        const releases =
          video.is_movie === 1 || video.season == null || video.episode == null
            ? parseAllReleases(html)
            : parseReleases(html, video.season, video.episode);
        if (releases.length === 0) {
          failedCount++;
          const durationMs = Date.now() - itemStart;
          const errMsg = `No source releases found on 4KHDHub (took ${formatDuration(durationMs)})`;
          await recordAttemptError(video.id, errMsg);
          details.push({ id: video.id, title: label, status: 'failed', error: errMsg, durationMs, durationText: formatDuration(durationMs) });
          continue;
        }

        const bestReleases = selectBestReleases(releases);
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
      }

      if (!directUrl) {
        failedCount++;
        const durationMs = Date.now() - itemStart;
        const errMsg = `Could not resolve any direct stream URL (took ${formatDuration(durationMs)})`;
        await recordAttemptError(video.id, errMsg);
        details.push({ id: video.id, title: label, status: 'failed', error: errMsg, durationMs, durationText: formatDuration(durationMs) });
        continue;
      }

      if (options.dryRun) {
        const durationMs = Date.now() - itemStart;
        details.push({ id: video.id, title: label, status: 'dry_run', durationMs, durationText: formatDuration(durationMs) });
        continue;
      }

      const uploadRes = await turbovio.uploadByRemoteUrl(directUrl, {
        title: `${titleRow.title} (${label})`,
      });

      if (!uploadRes.success || !uploadRes.playCode) {
        failedCount++;
        const durationMs = Date.now() - itemStart;
        const errMsg = `${uploadRes.error || 'Turbovio upload failed'} (took ${formatDuration(durationMs)})`;
        await recordAttemptError(video.id, errMsg);
        details.push({ id: video.id, title: label, status: 'failed', error: errMsg, durationMs, durationText: formatDuration(durationMs) });
        continue;
      }

      await updateTurbovioVideoUpload(video.id, {
        playCode: uploadRes.playCode,
        embedUrl: uploadRes.embedUrl!,
        sourceUrl: directUrl,
        resolution: chosenRes,
      });

      uploadedCount++;
      const durationMs = Date.now() - itemStart;
      details.push({ id: video.id, title: label, status: 'uploaded', playCode: uploadRes.playCode, durationMs, durationText: formatDuration(durationMs) });
    } catch (err) {
      failedCount++;
      const durationMs = Date.now() - itemStart;
      const errMsg = `${(err as Error).message} (took ${formatDuration(durationMs)})`;
      await recordAttemptError(video.id, errMsg);
      details.push({ id: video.id, title: label, status: 'failed', error: errMsg, durationMs, durationText: formatDuration(durationMs) });
    }
  }

  const totalDurationMs = Date.now() - batchStart;
  return {
    eligible: videos.length,
    uploaded: uploadedCount,
    failed: failedCount,
    totalDurationMs,
    totalDurationText: formatDuration(totalDurationMs),
    details,
  };
}
