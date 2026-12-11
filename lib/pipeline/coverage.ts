/**
 * 4KHDHub Asian Catalog Coverage Audit
 *
 * Scans 4KHDHub Korean & Chinese categories, compares against our DB `titles` table,
 * and reports exactly what is left on 4KHDHub so we can achieve 100% coverage.
 */

import { FourKHdHubClient } from '../scraper/client';
import { parseDetails, parseAllReleases, extractPageAudioLanguages } from '../scraper/parser';
import { meetsAudioCriteria } from '../utils/audio-filter';
import { dbAll } from '../db/client';
import { upsertTitle } from '../db/queries';
import { ASIAN_DISCOVERY_CATEGORIES } from './discover';

export interface MissingTitleItem {
  slug: string;
  title: string;
  category: string;
  posterUrl?: string;
}

export interface CategoryCoverageStat {
  category: string;
  onSite: number;
  inDb: number;
  missing: number;
  pagesScanned: number;
}

export interface CoverageReport {
  scannedAt: string;
  categories: CategoryCoverageStat[];
  totalUniqueOnSite: number;
  alreadyInDb: number;
  missingCount: number;
  missingTitles: MissingTitleItem[];
}

export async function auditSiteCoverage(options: {
  maxPagesPerCategory?: number;
  categories?: string[];
} = {}): Promise<CoverageReport> {
  const maxPages = options.maxPagesPerCategory ?? 10;
  const categories = options.categories ?? ASIAN_DISCOVERY_CATEGORIES;
  const client = new FourKHdHubClient();

  const dbRows = await dbAll<{ slug: string }>('SELECT slug FROM titles');
  const existingSlugs = new Set(dbRows.map(r => r.slug));

  const uniqueBySlug = new Map<string, MissingTitleItem>();
  const categoryStats: CategoryCoverageStat[] = [];

  for (const category of categories) {
    const catSlugs = new Set<string>();
    let pagesScanned = 0;

    for (let page = 1; page <= maxPages; page++) {
      try {
        const results = await client.listCategory(category, page);
        if (results.length === 0) break;
        pagesScanned++;

        for (const item of results) {
          catSlugs.add(item.id);
          if (!uniqueBySlug.has(item.id)) {
            uniqueBySlug.set(item.id, {
              slug: item.id,
              title: item.title,
              category,
              posterUrl: item.posterUrl,
            });
          }
        }
        await sleep(300);
      } catch {
        break;
      }
    }

    let inDb = 0;
    for (const s of catSlugs) {
      if (existingSlugs.has(s)) inDb++;
    }

    categoryStats.push({
      category,
      onSite: catSlugs.size,
      inDb,
      missing: catSlugs.size - inDb,
      pagesScanned,
    });
  }

  const missingTitles: MissingTitleItem[] = [];
  let alreadyInDb = 0;

  for (const [slug, item] of uniqueBySlug.entries()) {
    if (existingSlugs.has(slug)) {
      alreadyInDb++;
    } else {
      missingTitles.push(item);
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    categories: categoryStats,
    totalUniqueOnSite: uniqueBySlug.size,
    alreadyInDb,
    missingCount: missingTitles.length,
    missingTitles,
  };
}

export async function ingestMissingCoverageTitles(
  items: MissingTitleItem[],
  options: { maxIngest?: number; minYear?: number } = {}
): Promise<{ attempted: number; added: number; skippedPreMinYear: number; skippedAudio: number; failed: number }> {
  const maxIngest = options.maxIngest ?? 25;
  const minYear = options.minYear ?? 2024;
  const client = new FourKHdHubClient();

  const slice = items.slice(0, maxIngest);
  let added = 0;
  let skippedPreMinYear = 0;
  let skippedAudio = 0;
  let failed = 0;

  for (const item of slice) {
    try {
      const html = await client.fetchRawHtml(item.slug);
      const details = parseDetails(item.slug, html);

      if (details.year != null && details.year < minYear) {
        skippedPreMinYear++;
        continue;
      }

      const pageLangs = extractPageAudioLanguages(html);
      const releases = parseAllReleases(html);
      const releaseLangs = new Set<string>();
      for (const r of releases) {
        for (const lang of r.audioLanguages) releaseLangs.add(lang);
      }
      const allLangs = [...new Set([...pageLangs, ...releaseLangs])];

      if (!meetsAudioCriteria(allLangs)) {
        skippedAudio++;
        continue;
      }

      await upsertTitle({
        slug: item.slug,
        title: details.title,
        kind: details.kind,
        year: details.year,
        posterUrl: details.posterUrl,
        audioLangs: allLangs,
      });
      added++;
      await sleep(400);
    } catch {
      failed++;
    }
  }

  return {
    attempted: slice.length,
    added,
    skippedPreMinYear,
    skippedAudio,
    failed,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
