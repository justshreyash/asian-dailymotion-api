/**
 * Database queries supporting both local SQLite and Turso Cloud DB.
 */

import { dbAll, dbGet, dbRun, dbExec } from './client';

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

export interface TitleRow {
  id: number;
  slug: string;
  title: string;
  kind: 'series' | 'movie';
  year: number | null;
  tmdb_id: number | null;
  poster_url: string | null;
  audio_langs: string;
  total_seasons: number;
  total_episodes: number;
  is_on_air: number;
  airing_status: string;
  next_air_date: string | null;
  last_air_date: string | null;
  last_scraped_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export async function upsertTitle(data: {
  slug: string;
  title: string;
  kind: 'series' | 'movie';
  year?: number;
  posterUrl?: string;
  audioLangs: string[];
}): Promise<TitleRow | undefined> {
  await dbRun(`
    INSERT INTO titles (slug, title, kind, year, poster_url, audio_langs)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      title = excluded.title,
      audio_langs = excluded.audio_langs,
      poster_url = COALESCE(excluded.poster_url, titles.poster_url),
      updated_at = datetime('now')
  `, [
    data.slug,
    data.title,
    data.kind,
    data.year ?? null,
    data.posterUrl ?? null,
    JSON.stringify(data.audioLangs),
  ]);

  return getTitleBySlug(data.slug);
}

export async function getTitleBySlug(slug: string): Promise<TitleRow | undefined> {
  return dbGet<TitleRow>('SELECT * FROM titles WHERE slug = ?', [slug]);
}

export async function getTitleByTmdbId(tmdbId: number): Promise<TitleRow | undefined> {
  return dbGet<TitleRow>('SELECT * FROM titles WHERE tmdb_id = ?', [tmdbId]);
}

export async function getTitlesWithoutTmdb(includeFailed = false): Promise<TitleRow[]> {
  if (includeFailed) {
    return dbAll<TitleRow>("SELECT * FROM titles WHERE tmdb_id IS NULL");
  }
  return dbAll<TitleRow>("SELECT * FROM titles WHERE tmdb_id IS NULL AND status != 'failed'");
}

export async function getOnAirTitles(): Promise<TitleRow[]> {
  return dbAll<TitleRow>("SELECT * FROM titles WHERE is_on_air = 1 OR airing_status = 'Returning Series' ORDER BY updated_at DESC");
}

export async function resetFailedTitles(): Promise<void> {
  await dbRun("UPDATE titles SET status = 'discovered' WHERE tmdb_id IS NULL AND status = 'failed'");
}

export async function toggleDmAccountActive(id: number, isActive: boolean): Promise<void> {
  await dbRun('UPDATE dm_accounts SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
}

export async function deleteDmAccount(id: number): Promise<void> {
  await dbRun('DELETE FROM dm_accounts WHERE id = ?', [id]);
}

export async function getTitlesByStatus(status: string): Promise<TitleRow[]> {
  return dbAll<TitleRow>('SELECT * FROM titles WHERE status = ?', [status]);
}

export async function getAllTitles(options: { q?: string; status?: string; kind?: string; limit?: number } = {}): Promise<TitleRow[]> {
  let sql = 'SELECT * FROM titles WHERE 1=1';
  const params: any[] = [];

  if (options.q) {
    sql += ' AND (title LIKE ? OR slug LIKE ? OR tmdb_id LIKE ?)';
    params.push(`%${options.q}%`, `%${options.q}%`, `%${options.q}%`);
  }
  if (options.status) {
    sql += ' AND status = ?';
    params.push(options.status);
  }
  if (options.kind) {
    sql += ' AND kind = ?';
    params.push(options.kind);
  }

  const limit = options.limit || 5000;
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(limit);

  return dbAll<TitleRow>(sql, params);
}

export async function getPaginatedTitles(options: {
  q?: string;
  status?: string;
  kind?: string;
  page?: number;
  limit?: number;
} = {}): Promise<{ titles: TitleRow[]; total: number; page: number; limit: number; totalPages: number }> {
  const page = Math.max(1, options.page || 1);
  const limit = Math.max(1, Math.min(100, options.limit || 20));
  const offset = (page - 1) * limit;

  let whereSql = ' WHERE 1=1';
  const whereParams: any[] = [];

  if (options.q) {
    whereSql += ' AND (title LIKE ? OR slug LIKE ? OR tmdb_id LIKE ?)';
    whereParams.push(`%${options.q}%`, `%${options.q}%`, `%${options.q}%`);
  }
  if (options.status && options.status !== 'all') {
    whereSql += ' AND status = ?';
    whereParams.push(options.status);
  }
  if (options.kind && options.kind !== 'all') {
    whereSql += ' AND kind = ?';
    whereParams.push(options.kind);
  }

  const countRow = await dbGet<{ total: number }>(`SELECT COUNT(*) as total FROM titles ${whereSql}`, whereParams);
  const total = countRow?.total || 0;

  const dataSql = `SELECT * FROM titles ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`;
  const titles = await dbAll<TitleRow>(dataSql, [...whereParams, limit, offset]);

  return {
    titles,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

export async function updateTitleTmdb(
  id: number,
  tmdbId: number,
  seasons?: number,
  episodes?: number,
  extra?: {
    year?: number;
    isOnAir?: boolean;
    airingStatus?: string;
    nextAirDate?: string;
    lastAirDate?: string;
    posterUrl?: string;
  }
): Promise<void> {
  await dbRun(`
    UPDATE titles SET
      tmdb_id = ?,
      year = COALESCE(?, year),
      total_seasons = COALESCE(?, total_seasons),
      total_episodes = COALESCE(?, total_episodes),
      is_on_air = COALESCE(?, is_on_air),
      airing_status = COALESCE(?, airing_status),
      next_air_date = COALESCE(?, next_air_date),
      last_air_date = COALESCE(?, last_air_date),
      poster_url = COALESCE(?, poster_url),
      updated_at = datetime('now')
    WHERE id = ?
  `, [
    tmdbId,
    extra?.year ?? null,
    seasons ?? null,
    episodes ?? null,
    extra?.isOnAir != null ? (extra.isOnAir ? 1 : 0) : null,
    extra?.airingStatus ?? null,
    extra?.nextAirDate ?? null,
    extra?.lastAirDate ?? null,
    extra?.posterUrl ?? null,
    id,
  ]);
}

export async function updateTitleAiringInfo(
  id: number,
  data: {
    year?: number;
    isOnAir?: boolean;
    airingStatus?: string;
    nextAirDate?: string;
    lastAirDate?: string;
    totalEpisodes?: number;
    lastScrapedAt?: string;
  }
): Promise<void> {
  await dbRun(`
    UPDATE titles SET
      year = COALESCE(?, year),
      is_on_air = COALESCE(?, is_on_air),
      airing_status = COALESCE(?, airing_status),
      next_air_date = ?,
      last_air_date = COALESCE(?, last_air_date),
      total_episodes = COALESCE(?, total_episodes),
      last_scraped_at = COALESCE(?, last_scraped_at),
      updated_at = datetime('now')
    WHERE id = ?
  `, [
    data.year ?? null,
    data.isOnAir != null ? (data.isOnAir ? 1 : 0) : null,
    data.airingStatus ?? null,
    data.nextAirDate ?? null,
    data.lastAirDate ?? null,
    data.totalEpisodes ?? null,
    data.lastScrapedAt ?? null,
    id,
  ]);
}

export async function updateTitleStatus(id: number, status: string): Promise<void> {
  await dbRun("UPDATE titles SET status = ?, updated_at = datetime('now') WHERE id = ?", [status, id]);
}

// ---------------------------------------------------------------------------
// Videos
// ---------------------------------------------------------------------------

export interface VideoRow {
  id: number;
  title_id: number;
  tmdb_id: number;
  season: number | null;
  episode: number | null;
  is_movie: number;
  dm_account_id: number | null;
  dm_video_id: string | null;
  dm_video_url: string | null;
  dm_title: string;
  source_url: string | null;
  resolution: string | null;
  file_size_mb: number | null;
  duration_seconds: number | null;
  upload_status: string;
  error_message: string | null;
  provider?: string | null;
  embed_url?: string | null;
  takedown_detected_at?: string | null;
  takedown_reason?: string | null;
  flagged_sources?: string | null;
  title_name?: string;
  title_slug?: string;
  title_status?: string;
  account_label?: string;
  poster_url?: string | null;
  created_at: string;
  updated_at: string;
}

export async function upsertVideo(data: {
  titleId: number;
  tmdbId: number;
  season?: number;
  episode?: number;
  isMovie: boolean;
  dmTitle: string;
  resolution?: string;
  fileSizeMb?: number;
}): Promise<VideoRow | undefined> {
  await dbRun(`
    INSERT INTO videos (title_id, tmdb_id, season, episode, is_movie, dm_title, resolution, file_size_mb)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tmdb_id, season, episode) DO UPDATE SET
      resolution = COALESCE(excluded.resolution, videos.resolution),
      file_size_mb = COALESCE(excluded.file_size_mb, videos.file_size_mb),
      updated_at = datetime('now')
  `, [
    data.titleId,
    data.tmdbId,
    data.season ?? null,
    data.episode ?? null,
    data.isMovie ? 1 : 0,
    data.dmTitle,
    data.resolution ?? null,
    data.fileSizeMb ?? null,
  ]);

  return getVideoByLookup(data.tmdbId, data.season, data.episode);
}

export async function getVideoByLookup(tmdbId: number, season?: number, episode?: number): Promise<VideoRow | undefined> {
  if (season != null && episode != null) {
    return dbGet<VideoRow>('SELECT * FROM videos WHERE tmdb_id = ? AND season = ? AND episode = ?', [tmdbId, season, episode]);
  }
  return dbGet<VideoRow>('SELECT * FROM videos WHERE tmdb_id = ? AND is_movie = 1', [tmdbId]);
}

export async function getVideosByTmdbId(tmdbId: number): Promise<VideoRow[]> {
  return dbAll<VideoRow>('SELECT * FROM videos WHERE tmdb_id = ? ORDER BY season, episode', [tmdbId]);
}

export async function getAllVideos(options: { q?: string; status?: string; limit?: number } = {}): Promise<VideoRow[]> {
  let sql = `
    SELECT v.*, t.title as title_name, t.poster_url as poster_url, a.label as account_label
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    LEFT JOIN dm_accounts a ON v.dm_account_id = a.id
    WHERE 1=1
  `;
  const params: any[] = [];

  if (options.q) {
    sql += ' AND (t.title LIKE ? OR v.dm_title LIKE ? OR v.dm_video_id LIKE ? OR v.tmdb_id LIKE ?)';
    params.push(`%${options.q}%`, `%${options.q}%`, `%${options.q}%`, `%${options.q}%`);
  }
  if (options.status) {
    sql += ' AND v.upload_status = ?';
    params.push(options.status);
  }

  const limit = options.limit || 200;
  sql += ' ORDER BY v.id DESC LIMIT ?';
  params.push(limit);

  return dbAll<VideoRow>(sql, params);
}

export async function getPaginatedVideos(options: {
  q?: string;
  status?: string;
  kind?: string;
  onlyUploaded?: boolean;
  page?: number;
  limit?: number;
} = {}): Promise<{ videos: VideoRow[]; total: number; page: number; limit: number; totalPages: number }> {
  const page = Math.max(1, options.page || 1);
  const limit = Math.max(1, Math.min(100, options.limit || 20));
  const offset = (page - 1) * limit;

  let whereSql = ' WHERE 1=1';
  const whereParams: any[] = [];

  if (options.onlyUploaded) {
    whereSql += " AND v.upload_status = 'uploaded' AND v.dm_video_id IS NOT NULL";
  } else if (options.status && options.status !== 'all') {
    whereSql += ' AND v.upload_status = ?';
    whereParams.push(options.status);
  }

  if (options.kind === 'movie') {
    whereSql += ' AND v.is_movie = 1';
  } else if (options.kind === 'series') {
    whereSql += ' AND v.is_movie = 0';
  }

  if (options.q) {
    whereSql += ' AND (t.title LIKE ? OR v.dm_title LIKE ? OR v.dm_video_id LIKE ? OR v.tmdb_id LIKE ?)';
    whereParams.push(`%${options.q}%`, `%${options.q}%`, `%${options.q}%`, `%${options.q}%`);
  }

  const countSql = `
    SELECT COUNT(*) as total 
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    ${whereSql}
  `;
  const countRow = await dbGet<{ total: number }>(countSql, whereParams);
  const total = countRow?.total || 0;

  const dataSql = `
    SELECT v.*, t.title as title_name, t.poster_url as poster_url, a.label as account_label
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    LEFT JOIN dm_accounts a ON v.dm_account_id = a.id
    ${whereSql}
    ORDER BY v.id DESC
    LIMIT ? OFFSET ?
  `;
  const videos = await dbAll<VideoRow>(dataSql, [...whereParams, limit, offset]);

  return {
    videos,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

export async function getTakedownVideos(limit = 100): Promise<VideoRow[]> {
  return dbAll<VideoRow>(`
    SELECT v.*, t.title as title_name, t.poster_url as poster_url, t.status as title_status, a.label as account_label
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    LEFT JOIN dm_accounts a ON v.dm_account_id = a.id
    WHERE v.upload_status = 'takedown'
    ORDER BY v.id DESC
    LIMIT ?
  `, [limit]);
}

export async function getPaginatedTakedowns(options: {
  page?: number;
  limit?: number;
} = {}): Promise<{ takedowns: VideoRow[]; total: number; page: number; limit: number; totalPages: number }> {
  const page = Math.max(1, options.page || 1);
  const limit = Math.max(1, Math.min(100, options.limit || 20));
  const offset = (page - 1) * limit;

  const countRow = await dbGet<{ total: number }>("SELECT COUNT(*) as total FROM videos WHERE upload_status = 'takedown'");
  const total = countRow?.total || 0;

  const takedowns = await dbAll<VideoRow>(`
    SELECT v.*, t.title as title_name, t.poster_url as poster_url, t.status as title_status, a.label as account_label
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    LEFT JOIN dm_accounts a ON v.dm_account_id = a.id
    WHERE v.upload_status = 'takedown'
    ORDER BY v.id DESC
    LIMIT ? OFFSET ?
  `, [limit, offset]);

  return {
    takedowns,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit) || 1,
  };
}

export async function getUploadedVideos(limit = 500): Promise<VideoRow[]> {
  return dbAll<VideoRow>(`
    SELECT v.*, t.title as title_name, a.label as account_label
    FROM videos v
    LEFT JOIN titles t ON v.title_id = t.id
    LEFT JOIN dm_accounts a ON v.dm_account_id = a.id
    WHERE v.upload_status = 'uploaded' AND v.dm_video_id IS NOT NULL
    ORDER BY v.id DESC
    LIMIT ?
  `, [limit]);
}

export async function markVideoTakedown(id: number, reason = 'Flagged by Dailymotion Automated Fingerprint Recognition'): Promise<void> {
  const video = await dbGet<VideoRow>('SELECT * FROM videos WHERE id = ?', [id]);
  const now = new Date().toISOString();

  let flaggedSources: any[] = [];
  try {
    flaggedSources = JSON.parse(video?.flagged_sources || '[]');
  } catch {}

  if (video?.source_url && !flaggedSources.some(f => f.url === video.source_url)) {
    flaggedSources.push({
      url: video.source_url,
      sizeMb: video.file_size_mb,
      resolution: video.resolution,
      reason,
      flaggedAt: now,
    });
  }

  await dbRun(`
    UPDATE videos SET
      upload_status = 'takedown',
      error_message = ?,
      takedown_reason = ?,
      takedown_detected_at = ?,
      flagged_sources = ?,
      updated_at = ?
    WHERE id = ?
  `, [reason, reason, now, JSON.stringify(flaggedSources), now, id]);

  // If video belonged to a swarm account, increment strike count on that account
  if (video && video.dm_account_id) {
    await incrementAccountStrike(video.dm_account_id, reason);
  }

  // Automatically place parent title on safe hold to pause immediate re-uploads until alternative fallback decision
  if (video && video.title_id) {
    await dbRun("UPDATE titles SET status = 'blacklisted', updated_at = datetime('now') WHERE id = ?", [video.title_id]);
    console.warn(`🛑 Safe hold: Title #${video.title_id} temporarily blacklisted until fallback retry.`);
  }
}

export async function markVideoEncodingError(id: number, reason = 'Dailymotion encoding error (unsupported codec or corrupted stream)'): Promise<void> {
  const video = await dbGet<VideoRow>('SELECT * FROM videos WHERE id = ?', [id]);
  const now = new Date().toISOString();

  let flaggedSources: any[] = [];
  try {
    flaggedSources = JSON.parse(video?.flagged_sources || '[]');
  } catch {}

  if (video?.source_url && !flaggedSources.some(f => f.url === video.source_url)) {
    flaggedSources.push({
      url: video.source_url,
      sizeMb: video.file_size_mb,
      resolution: video.resolution,
      reason,
      flaggedAt: now,
    });
  }

  await dbRun(`
    UPDATE videos SET
      upload_status = 'pending',
      dm_account_id = NULL,
      dm_video_id = NULL,
      dm_video_url = NULL,
      source_url = NULL,
      flagged_sources = ?,
      error_message = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `, [JSON.stringify(flaggedSources), reason, id]);

  // Ensure parent title is kept/restored to 'processing' (not blacklisted!) so the pipeline picks up a clean alternative release
  if (video && video.title_id) {
    const parentTitle = await dbGet<{ status: string }>('SELECT status FROM titles WHERE id = ?', [video.title_id]);
    if (parentTitle && parentTitle.status !== 'blacklisted') {
      await dbRun("UPDATE titles SET status = 'processing', updated_at = datetime('now') WHERE id = ?", [video.title_id]);
    }
  }
}

export async function blacklistTitle(id: number): Promise<void> {
  await dbRun("UPDATE titles SET status = 'blacklisted', updated_at = datetime('now') WHERE id = ?", [id]);
}

export async function unblacklistTitle(id: number): Promise<void> {
  await dbRun("UPDATE titles SET status = 'discovered', updated_at = datetime('now') WHERE id = ?", [id]);
}

export async function requeueTakedownVideo(id: number): Promise<void> {
  const video = await dbGet<VideoRow>('SELECT * FROM videos WHERE id = ?', [id]);
  const now = new Date().toISOString();

  let flaggedSources: any[] = [];
  try {
    flaggedSources = JSON.parse(video?.flagged_sources || '[]');
  } catch {}

  if (video?.source_url && !flaggedSources.some(f => f.url === video.source_url)) {
    flaggedSources.push({
      url: video.source_url,
      sizeMb: video.file_size_mb,
      resolution: video.resolution,
      reason: video.takedown_reason || 'Fingerprint Recognition Suspension',
      flaggedAt: now,
    });
  }

  await dbRun(`
    UPDATE videos SET
      upload_status = 'pending',
      dm_account_id = NULL,
      dm_video_id = NULL,
      dm_video_url = NULL,
      source_url = NULL,
      flagged_sources = ?,
      error_message = 'Requeued for alternative release fallback upload',
      updated_at = datetime('now')
    WHERE id = ?
  `, [JSON.stringify(flaggedSources), id]);

  // Automatically unblock parent title to 'processing' so pipeline immediately ingests alternative encode
  if (video && video.title_id) {
    await dbRun("UPDATE titles SET status = 'processing', updated_at = datetime('now') WHERE id = ?", [video.title_id]);
    console.log(`✅ Title #${video.title_id} restored to 'processing' for alternative release retry.`);
  }
}

export async function requeueAllTakedowns(): Promise<number> {
  const takedowns = await dbAll<VideoRow>("SELECT * FROM videos WHERE upload_status = 'takedown'");
  for (const v of takedowns) {
    await requeueTakedownVideo(v.id);
  }
  return takedowns.length;
}

export async function dismissTakedownVideo(id: number): Promise<void> {
  await dbRun(`
    UPDATE videos SET
      upload_status = 'archived',
      updated_at = datetime('now')
    WHERE id = ?
  `, [id]);
}

export async function getPendingVideos(limit = 10): Promise<VideoRow[]> {
  return dbAll<VideoRow>("SELECT * FROM videos WHERE upload_status = 'pending' LIMIT ?", [limit]);
}

export async function updateVideoUpload(id: number, data: {
  dmAccountId: number;
  dmVideoId: string;
  dmVideoUrl: string;
  sourceUrl: string;
  durationSeconds?: number;
}): Promise<void> {
  await dbRun(`
    UPDATE videos SET
      dm_account_id = ?,
      dm_video_id = ?,
      dm_video_url = ?,
      source_url = ?,
      duration_seconds = COALESCE(?, duration_seconds, 0),
      upload_status = 'uploaded',
      error_message = NULL,
      updated_at = datetime('now')
    WHERE id = ?
  `, [data.dmAccountId, data.dmVideoId, data.dmVideoUrl, data.sourceUrl, data.durationSeconds ?? null, id]);
}

export async function updateTurbovioVideoUpload(id: number, data: {
  playCode: string;
  embedUrl: string;
  sourceUrl: string;
  durationSeconds?: number;
  resolution?: string;
}): Promise<void> {
  await dbRun(`
    UPDATE videos SET
      provider = 'turbovio',
      dm_account_id = NULL,
      dm_video_id = ?,
      dm_video_url = ?,
      embed_url = ?,
      source_url = ?,
      duration_seconds = COALESCE(?, duration_seconds, 0),
      resolution = COALESCE(?, resolution),
      upload_status = 'uploaded',
      error_message = NULL,
      updated_at = datetime('now')
    WHERE id = ?
  `, [
    data.playCode,
    data.embedUrl,
    data.embedUrl,
    data.sourceUrl,
    data.durationSeconds ?? null,
    data.resolution ?? null,
    id,
  ]);

  // Check if title should be healed / marked completed or processing
  const video = await dbGet<VideoRow>('SELECT * FROM videos WHERE id = ?', [id]);
  if (video && video.title_id) {
    const remainingUnuploaded = await dbAll<VideoRow>(
      "SELECT id FROM videos WHERE title_id = ? AND upload_status != 'uploaded'",
      [video.title_id]
    );
    if (remainingUnuploaded.length === 0) {
      await updateTitleStatus(video.title_id, 'completed');
    } else {
      const title = await dbGet<{ status: string }>('SELECT status FROM titles WHERE id = ?', [video.title_id]);
      if (title && title.status === 'blacklisted') {
        await updateTitleStatus(video.title_id, 'processing');
      }
    }
  }
}

/**
 * Strictly returns ONLY videos that cannot go to Dailymotion:
 * - Parent title is blacklisted (copyright/DMCA)
 * - Video had a Dailymotion takedown or permanent failure
 * - Video had an encoding error or exceeded Dailymotion's 3.8GB limit
 */
export async function getTurbovioEligibleVideos(): Promise<VideoRow[]> {
  return dbAll<VideoRow>(`
    SELECT v.*, t.title as title_name, t.slug as title_slug, t.status as title_status, t.poster_url as poster_url
    FROM videos v
    JOIN titles t ON v.title_id = t.id
    WHERE (v.upload_status != 'uploaded' OR v.provider = 'playmate')
      AND (
        t.status = 'blacklisted'
        OR v.upload_status IN ('takedown', 'failed')
        OR v.error_message LIKE '%encoding error%'
        OR v.error_message LIKE '%Auto-healed%'
        OR v.error_message LIKE '%exceeds 3.8GB%'
        OR v.error_message LIKE '%cannot go to Dailymotion%'
      )
    ORDER BY t.title, v.season, v.episode
  `);
}

export async function updateVideoHold(id: number, reason: string): Promise<void> {
  await dbRun(`
    UPDATE videos SET
      upload_status = 'on_hold',
      error_message = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `, [reason, id]);
}

export async function resetHoldVideos(): Promise<number> {
  const result = await dbRun(`
    UPDATE videos SET
      upload_status = 'pending',
      error_message = NULL,
      updated_at = datetime('now')
    WHERE upload_status IN ('on_hold', 'failed')
  `);
  return result.changes || 0;
}

export async function getHoldVideos(limit = 50): Promise<VideoRow[]> {
  return dbAll<VideoRow>("SELECT * FROM videos WHERE upload_status = 'on_hold' ORDER BY id ASC LIMIT ?", [limit]);
}

export async function updateVideoError(id: number, error: string): Promise<void> {
  await dbRun(`
    UPDATE videos SET
      upload_status = 'on_hold',
      error_message = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `, [error, id]);
}

// ---------------------------------------------------------------------------
// DM Accounts & Strike Management
// ---------------------------------------------------------------------------

export interface DmAccountRow {
  id: number;
  label: string;
  api_key: string;
  api_secret: string;
  access_token: string | null;
  token_expires: string | null;
  upload_count: number;
  daily_upload_count: number;
  daily_duration_seconds: number;
  daily_reset_at: string | null;
  strike_count: number;
  status: string; // 'active' | 'warning' | 'quarantined'
  is_active: number;
  last_used_at: string | null;
  created_at: string;
}

export async function addDmAccount(data: {
  label: string;
  apiKey: string;
  apiSecret: string;
}): Promise<DmAccountRow | undefined> {
  const today = new Date().toISOString().slice(0, 10);
  await dbRun(`
    INSERT INTO dm_accounts (label, api_key, api_secret, strike_count, status, is_active, daily_upload_count, daily_duration_seconds, daily_reset_at)
    VALUES (?, ?, ?, 0, 'active', 1, 0, 0, ?)
  `, [data.label, data.apiKey, data.apiSecret, today]);

  // When a new account is added to the swarm, immediately release any on-hold videos back to pending
  await resetHoldVideos();

  return dbGet<DmAccountRow>('SELECT * FROM dm_accounts WHERE label = ? ORDER BY id DESC LIMIT 1', [data.label]);
}

export const DAILY_UPLOAD_LIMIT = 14; // Standard Dailymotion limit is 15 videos/day
export const DAILY_DURATION_LIMIT_SECONDS = 34200; // 9.5 hours safe buffer (Standard Dailymotion limit is 10 hours/day)
export const MAX_ALLOWED_STRIKES = 2; // Auto-quarantine at 2 strikes to prevent account termination

export async function performDailyResetIfNeeded(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const resetRes = await dbRun(`
    UPDATE dm_accounts
    SET daily_upload_count = 0, daily_duration_seconds = 0, daily_reset_at = ?
    WHERE daily_reset_at IS NULL OR daily_reset_at < ?
  `, [today, today]);

  // When accounts reset for the new day, unblock all hold/failed videos and processing titles
  if (resetRes.changes > 0) {
    const releasedCount = await resetHoldVideos();
    // Also ensure all uncompleted catalog titles are ready for automated ingestion
    await dbRun(`
      UPDATE titles 
      SET status = 'processing', updated_at = datetime('now')
      WHERE status NOT IN ('completed', 'blacklisted')
    `);
    console.log(`🌅 Daily quota reset executed for ${resetRes.changes} swarm accounts. ${releasedCount} hold/failed queue videos released to pending.`);
  }
}

export async function getActiveDmAccounts(): Promise<DmAccountRow[]> {
  await performDailyResetIfNeeded();

  return dbAll<DmAccountRow>(`
    SELECT * FROM dm_accounts
    WHERE is_active = 1 
      AND COALESCE(status, 'active') != 'quarantined'
      AND COALESCE(strike_count, 0) < ?
      AND daily_upload_count < ?
      AND COALESCE(daily_duration_seconds, 0) < ?
    ORDER BY COALESCE(last_used_at, '1970-01-01') ASC, daily_upload_count ASC
  `, [MAX_ALLOWED_STRIKES, DAILY_UPLOAD_LIMIT, DAILY_DURATION_LIMIT_SECONDS]);
}

export async function getAllDmAccounts(): Promise<DmAccountRow[]> {
  return dbAll<DmAccountRow>('SELECT * FROM dm_accounts ORDER BY id ASC');
}

export async function incrementAccountStrike(id: number, reason?: string): Promise<void> {
  const account = await dbGet<DmAccountRow>('SELECT * FROM dm_accounts WHERE id = ?', [id]);
  if (!account) return;

  const newStrikeCount = (account.strike_count || 0) + 1;
  let newStatus = 'active';

  if (newStrikeCount >= MAX_ALLOWED_STRIKES) {
    newStatus = 'quarantined';
    console.warn(`🚨 Account #${id} ("${account.label}") reached ${newStrikeCount} strikes! AUTO-QUARANTINING node to protect account.`);
    await dbRun(`
      UPDATE dm_accounts SET
        strike_count = ?,
        status = 'quarantined',
        is_active = 0,
        last_used_at = datetime('now')
      WHERE id = ?
    `, [newStrikeCount, id]);
  } else {
    newStatus = 'warning';
    console.warn(`⚠️ Account #${id} ("${account.label}") received strike ${newStrikeCount}/${MAX_ALLOWED_STRIKES}.`);
    await dbRun(`
      UPDATE dm_accounts SET
        strike_count = ?,
        status = 'warning',
        last_used_at = datetime('now')
      WHERE id = ?
    `, [newStrikeCount, id]);
  }
}

export async function resetAccountStrikes(id: number): Promise<void> {
  await dbRun(`
    UPDATE dm_accounts SET
      strike_count = 0,
      status = 'active',
      is_active = 1,
      last_used_at = datetime('now')
    WHERE id = ?
  `, [id]);
  console.log(`✅ Strikes reset and node #${id} reactivated.`);
}

export async function quarantineDmAccount(id: number): Promise<void> {
  await dbRun(`
    UPDATE dm_accounts SET status = 'quarantined', is_active = 0 WHERE id = ?
  `, [id]);
}

export async function reactivateDmAccount(id: number): Promise<void> {
  await dbRun(`
    UPDATE dm_accounts SET status = 'active', is_active = 1 WHERE id = ?
  `, [id]);
}

export async function updateDmAccountToken(id: number, token: string, expiresAt: string): Promise<void> {
  await dbRun(`
    UPDATE dm_accounts SET access_token = ?, token_expires = ? WHERE id = ?
  `, [token, expiresAt, id]);
}

export async function incrementDmAccountUpload(id: number, durationSeconds = 3600): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  await performDailyResetIfNeeded();

  await dbRun(`
    UPDATE dm_accounts SET
      upload_count = upload_count + 1,
      daily_upload_count = daily_upload_count + 1,
      daily_duration_seconds = COALESCE(daily_duration_seconds, 0) + ?,
      daily_reset_at = ?,
      last_used_at = datetime('now')
    WHERE id = ?
  `, [durationSeconds, today, id]);
}

export async function deactivateDmAccount(id: number): Promise<void> {
  await dbRun('UPDATE dm_accounts SET is_active = 0 WHERE id = ?', [id]);
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export async function getStats(): Promise<{
  totalTitles: number;
  tmdbMatchedTitles: number;
  totalVideos: number;
  uploadedVideos: number;
  pendingVideos: number;
  takedownVideos: number;
  failedVideos: number;
  holdVideos: number;
  totalStorageMb: number;
  activeAccounts: number;
  quarantinedAccounts: number;
}> {
  const [vidStats, titleStats, accStats] = await Promise.all([
    dbGet<{
      totalVideos: number;
      uploadedVideos: number;
      pendingVideos: number;
      takedownVideos: number;
      failedVideos: number;
      holdVideos: number;
      totalStorageMb: number;
    }>(`
      SELECT 
        COUNT(*) as totalVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'uploaded' AND dm_video_id IS NOT NULL AND COALESCE(provider, 'dailymotion') != 'playmate' THEN 1 ELSE 0 END), 0) as uploadedVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'pending' THEN 1 ELSE 0 END), 0) as pendingVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'takedown' THEN 1 ELSE 0 END), 0) as takedownVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'failed' THEN 1 ELSE 0 END), 0) as failedVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'on_hold' THEN 1 ELSE 0 END), 0) as holdVideos,
        COALESCE(SUM(CASE WHEN upload_status = 'uploaded' THEN COALESCE(file_size_mb, 1100) ELSE 0 END), 0) as totalStorageMb
      FROM videos
    `),
    dbGet<{
      totalTitles: number;
      tmdbMatchedTitles: number;
    }>(`
      SELECT
        COUNT(*) as totalTitles,
        COALESCE(SUM(CASE WHEN tmdb_id IS NOT NULL THEN 1 ELSE 0 END), 0) as tmdbMatchedTitles
      FROM titles
    `),
    dbGet<{
      activeAccounts: number;
      quarantinedAccounts: number;
    }>(`
      SELECT
        COALESCE(SUM(CASE WHEN is_active = 1 AND COALESCE(status, 'active') != 'quarantined' THEN 1 ELSE 0 END), 0) as activeAccounts,
        COALESCE(SUM(CASE WHEN is_active = 0 OR status = 'quarantined' THEN 1 ELSE 0 END), 0) as quarantinedAccounts
      FROM dm_accounts
    `),
  ]);

  return {
    totalTitles: Number(titleStats?.totalTitles) || 0,
    tmdbMatchedTitles: Number(titleStats?.tmdbMatchedTitles) || 0,
    totalVideos: Number(vidStats?.totalVideos) || 0,
    uploadedVideos: Number(vidStats?.uploadedVideos) || 0,
    pendingVideos: Number(vidStats?.pendingVideos) || 0,
    takedownVideos: Number(vidStats?.takedownVideos) || 0,
    failedVideos: Number(vidStats?.failedVideos) || 0,
    holdVideos: Number(vidStats?.holdVideos) || 0,
    totalStorageMb: Number(vidStats?.totalStorageMb) || 0,
    activeAccounts: Number(accStats?.activeAccounts) || 0,
    quarantinedAccounts: Number(accStats?.quarantinedAccounts) || 0,
  };
}
