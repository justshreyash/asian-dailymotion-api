import { defineEventHandler, getRouterParam, setResponseStatus, setHeader } from 'h3';
import { getVideoByLookup, getTitleByTmdbId } from '../../../../../lib/db/queries';

export default defineEventHandler(async (event) => {
  const tmdbId = parseInt(getRouterParam(event, 'tmdbid') || '', 10);
  const season = parseInt(getRouterParam(event, 'season') || '', 10);
  const episode = parseInt(getRouterParam(event, 'episode') || '', 10);

  if (isNaN(tmdbId) || isNaN(season) || isNaN(episode) || season < 1 || episode < 1) {
    setResponseStatus(event, 400);
    return {
      error: 'Invalid parameters: tmdbid, season, and episode must be positive integers.',
      status: 'invalid_request',
    };
  }

  const title = await getTitleByTmdbId(tmdbId);
  const video = await getVideoByLookup(tmdbId, season, episode);
  const isDeadPlaymate = video && (video.provider === 'playmate' || video.dm_video_url?.includes('playmate.to'));

  if (video && video.upload_status === 'uploaded' && video.dm_video_id && !isDeadPlaymate) {
    const isTurbovio = video.provider === 'turbovio' || video.dm_video_url?.includes('turbovio.com');
    const playerBase = (process.env.TURBOVIO_PLAYER_DOMAIN || 'https://turbovio.com/e').replace(/\/+$/, '');
    const embedUrl = video.embed_url || (isTurbovio
      ? `${playerBase}/${video.dm_video_id}`
      : `https://geo.dailymotion.com/player.html?video=${video.dm_video_id}`);

    setHeader(event, 'Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return {
      tmdb_id: tmdbId,
      title: title?.title || null,
      season,
      episode,
      status: 'ready',
      provider: isTurbovio ? 'turbovio' : 'dailymotion',
      is_movie: false,
      is_on_air: Boolean(title?.is_on_air),
      airing_status: title?.airing_status || 'Ended',
      dm_video_id: video.dm_video_id,
      dm_video_url: video.dm_video_url,
      dm_embed_url: embedUrl,
      embed_url: embedUrl,
      resolution: video.resolution || '1080p',
      duration_seconds: video.duration_seconds || 0,
      upload_status: 'uploaded',
    };
  }

  if (title?.status === 'blacklisted') {
    setResponseStatus(event, 403);
    return {
      tmdb_id: tmdbId,
      title: title.title,
      season,
      episode,
      status: 'blacklisted',
      message: 'This title is blacklisted from automated uploads to protect worker channels from copyright strikes.',
      dm_video_id: null,
      dm_video_url: null,
      dm_embed_url: null,
    };
  }

  if (video && (video.upload_status === 'pending' || video.upload_status === 'uploading')) {
    return {
      tmdb_id: tmdbId,
      title: title?.title || null,
      season,
      episode,
      status: 'pending_upload',
      is_movie: false,
      is_on_air: Boolean(title?.is_on_air),
      airing_status: title?.airing_status || 'Ended',
      message: `Episode S${season}E${episode} is indexed in catalog and pending upload to Dailymotion.`,
      dm_video_id: null,
      dm_video_url: null,
      dm_embed_url: null,
      upload_status: video.upload_status,
      retry_after_seconds: 300,
    };
  }

  if (video && video.upload_status === 'takedown') {
    return {
      tmdb_id: tmdbId,
      title: title?.title || null,
      season,
      episode,
      status: 'pending_replacement',
      is_movie: false,
      is_on_air: Boolean(title?.is_on_air),
      airing_status: title?.airing_status || 'Ended',
      message: `Episode S${season}E${episode} stream mirror is currently undergoing automated re-encoding / replacement release migration.`,
      dm_video_id: null,
      dm_video_url: null,
      dm_embed_url: null,
      retry_after_seconds: 300,
    };
  }

  if (title) {
    const isOnAir = Boolean(title.is_on_air || title.airing_status === 'Returning Series');

    if (title.total_episodes > 0 && episode > title.total_episodes) {
      setResponseStatus(event, 404);
      return {
        error: `Episode S${season}E${episode} exceeds total known episodes (${title.total_episodes}) for this series.`,
        tmdb_id: tmdbId,
        title: title.title,
        status: 'episode_out_of_range',
        total_episodes: title.total_episodes,
      };
    }

    if (isOnAir) {
      return {
        tmdb_id: tmdbId,
        title: title.title,
        season,
        episode,
        status: 'pending_source',
        is_on_air: true,
        airing_status: title.airing_status,
        next_air_date: title.next_air_date,
        last_air_date: title.last_air_date,
        total_episodes: title.total_episodes,
        message: `Episode S${season}E${episode} is on-air or upcoming. Not yet published on source (4KHDHub). Background scheduler checks regularly for new releases.`,
        dm_video_id: null,
        dm_video_url: null,
        dm_embed_url: null,
        retry_after_hours: 6,
      };
    }

    setResponseStatus(event, 404);
    return {
      tmdb_id: tmdbId,
      title: title.title,
      season,
      episode,
      status: 'pending_source',
      is_on_air: false,
      airing_status: title.airing_status || 'Ended',
      message: `Episode S${season}E${episode} is not currently available from source mirrors or pending ingestion.`,
      dm_video_id: null,
      dm_video_url: null,
      dm_embed_url: null,
    };
  }

  setResponseStatus(event, 404);
  return {
    error: `Title with TMDB ID ${tmdbId} not found in Korean drama catalog.`,
    status: 'title_not_found',
    tmdb_id: tmdbId,
  };
});
