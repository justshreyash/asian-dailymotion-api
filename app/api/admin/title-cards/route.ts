import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/auth';
import { dbAll, dbGet } from '@/lib/db/client';
import type { TitleRow, VideoRow } from '@/lib/db/queries';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export async function GET(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();
    const kind = searchParams.get('kind') || 'all';
    const filter = searchParams.get('filter') || 'all'; // 'all' | 'has_available' | 'has_missing'
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(60, parseInt(searchParams.get('limit') || '24', 10)));
    const offset = (page - 1) * limit;

    let whereSql = ' WHERE tmdb_id IS NOT NULL';
    const whereParams: any[] = [];

    if (q) {
      whereSql += ' AND (title LIKE ? OR slug LIKE ? OR CAST(tmdb_id AS TEXT) LIKE ?)';
      whereParams.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (kind === 'series' || kind === 'movie') {
      whereSql += ' AND kind = ?';
      whereParams.push(kind);
    }

    if (filter === 'has_available') {
      whereSql += ` AND EXISTS (
        SELECT 1 FROM videos v
        WHERE v.title_id = titles.id
          AND v.upload_status = 'uploaded'
          AND v.dm_video_id IS NOT NULL
          AND COALESCE(v.provider, 'dailymotion') != 'playmate'
      )`;
    } else if (filter === 'has_missing') {
      whereSql += ` AND (
        (kind = 'movie' AND NOT EXISTS (
          SELECT 1 FROM videos v
          WHERE v.title_id = titles.id
            AND v.upload_status = 'uploaded'
            AND v.dm_video_id IS NOT NULL
            AND COALESCE(v.provider, 'dailymotion') != 'playmate'
        ))
        OR (kind = 'series' AND (
          total_episodes > (
            SELECT COUNT(*) FROM videos v
            WHERE v.title_id = titles.id
              AND v.upload_status = 'uploaded'
              AND v.dm_video_id IS NOT NULL
              AND COALESCE(v.provider, 'dailymotion') != 'playmate'
          )
          OR EXISTS (
            SELECT 1 FROM videos v
            WHERE v.title_id = titles.id
              AND v.upload_status != 'uploaded'
          )
        ))
      )`;
    }

    const countRow = await dbGet<{ total: number }>(`SELECT COUNT(*) as total FROM titles ${whereSql}`, whereParams);
    const total = countRow?.total || 0;

    const titles = await dbAll<TitleRow>(
      `SELECT * FROM titles ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...whereParams, limit, offset]
    );

    const titleIds = titles.map(t => t.id);
    const videosByTitle = new Map<number, VideoRow[]>();

    if (titleIds.length > 0) {
      const placeholders = titleIds.map(() => '?').join(',');
      const allVideos = await dbAll<VideoRow>(
        `SELECT * FROM videos WHERE title_id IN (${placeholders}) ORDER BY COALESCE(season, 1) ASC, COALESCE(episode, 1) ASC`,
        titleIds
      );
      for (const v of allVideos) {
        const arr = videosByTitle.get(v.title_id) || [];
        arr.push(v);
        videosByTitle.set(v.title_id, arr);
      }
    }

    const playerBase = (process.env.TURBOVIO_PLAYER_DOMAIN || 'https://turbovio.com/e').replace(/\/+$/, '');

    const cards = titles.map(t => {
      const vids = videosByTitle.get(t.id) || [];
      const epMap = new Map<string, VideoRow>();
      let maxEpInSeason1 = 0;

      for (const v of vids) {
        const s = t.kind === 'movie' ? 0 : (v.season || 1);
        const e = t.kind === 'movie' ? 1 : (v.episode || 1);
        epMap.set(`${s}-${e}`, v);
        if (s === 1 && e > maxEpInSeason1) maxEpInSeason1 = e;
      }

      const expectedCount =
        t.kind === 'movie'
          ? 1
          : Math.max(t.total_episodes || 0, maxEpInSeason1, vids.length);

      const episodes: Array<{
        videoId: number | null;
        season: number;
        episode: number;
        status: string;
        provider: string | null;
        dmVideoId: string | null;
        embedUrl: string | null;
        watchUrl: string | null;
        apiPath: string;
        resolution: string | null;
      }> = [];

      if (t.kind === 'movie') {
        const v = epMap.get('0-1') || vids[0];
        const isDeadPlaymate = v && (v.provider === 'playmate' || v.dm_video_url?.includes('playmate.to'));
        const isUploaded = Boolean(v && v.upload_status === 'uploaded' && v.dm_video_id && !isDeadPlaymate);
        const isTurbovio = Boolean(v && (v.provider === 'turbovio' || v.dm_video_url?.includes('turbovio.com')));
        const embedUrl = isUploaded && v
          ? (v.embed_url || (isTurbovio ? `${playerBase}/${v.dm_video_id}` : `https://geo.dailymotion.com/player.html?video=${v.dm_video_id}`))
          : null;
        const watchUrl = isUploaded && v
          ? (isTurbovio ? embedUrl : (v.dm_video_url || `https://www.dailymotion.com/video/${v.dm_video_id}`))
          : null;

        episodes.push({
          videoId: v?.id ?? null,
          season: 0,
          episode: 1,
          status: isUploaded ? 'uploaded' : (v?.upload_status || 'missing'),
          provider: isUploaded ? (isTurbovio ? 'turbovio' : 'dailymotion') : null,
          dmVideoId: isUploaded ? (v?.dm_video_id ?? null) : null,
          embedUrl,
          watchUrl,
          apiPath: `/ko/${t.tmdb_id}`,
          resolution: v?.resolution ?? null,
        });
      } else {
        // Include all recorded episodes plus any missing slots up to total_episodes in Season 1
        const seenKeys = new Set<string>();
        const pushEp = (s: number, e: number, v?: VideoRow) => {
          const key = `${s}-${e}`;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);

          const isDeadPlaymate = v && (v.provider === 'playmate' || v.dm_video_url?.includes('playmate.to'));
          const isUploaded = Boolean(v && v.upload_status === 'uploaded' && v.dm_video_id && !isDeadPlaymate);
          const isTurbovio = Boolean(v && (v.provider === 'turbovio' || v.dm_video_url?.includes('turbovio.com')));
          const embedUrl = isUploaded && v
            ? (v.embed_url || (isTurbovio ? `${playerBase}/${v.dm_video_id}` : `https://geo.dailymotion.com/player.html?video=${v.dm_video_id}`))
            : null;
          const watchUrl = isUploaded && v
            ? (isTurbovio ? embedUrl : (v.dm_video_url || `https://www.dailymotion.com/video/${v.dm_video_id}`))
            : null;

          episodes.push({
            videoId: v?.id ?? null,
            season: s,
            episode: e,
            status: isUploaded ? 'uploaded' : (v?.upload_status || 'missing'),
            provider: isUploaded ? (isTurbovio ? 'turbovio' : 'dailymotion') : null,
            dmVideoId: isUploaded ? (v?.dm_video_id ?? null) : null,
            embedUrl,
            watchUrl,
            apiPath: `/ko/${t.tmdb_id}/${s}/${e}`,
            resolution: v?.resolution ?? null,
          });
        };

        for (const v of vids) {
          pushEp(v.season || 1, v.episode || 1, v);
        }
        const s1Target = Math.max(t.total_episodes || 0, maxEpInSeason1);
        for (let e = 1; e <= s1Target; e++) {
          if (!seenKeys.has(`1-${e}`)) {
            pushEp(1, e, undefined);
          }
        }
        episodes.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
      }

      const availableCount = episodes.filter(ep => ep.status === 'uploaded').length;
      const takedownCount = episodes.filter(ep => ep.status === 'takedown').length;
      const missingCount = Math.max(0, episodes.length - availableCount);

      return {
        id: t.id,
        title: t.title,
        slug: t.slug,
        kind: t.kind,
        year: t.year,
        tmdbId: t.tmdb_id,
        posterUrl: t.poster_url,
        status: t.status,
        totalSeasons: t.total_seasons,
        totalEpisodes: expectedCount,
        availableCount,
        takedownCount,
        missingCount,
        apiSummaryPath: `/ko/${t.tmdb_id}`,
        episodes,
      };
    });

    return NextResponse.json({
      cards,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
