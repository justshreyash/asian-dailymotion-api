/**
 * 4KHDHub Asian Catalog Coverage Audit CLI
 *
 * Usage:
 *   npx tsx scripts/audit-coverage.ts                # Scan 10 pages per category and print missing titles
 *   npx tsx scripts/audit-coverage.ts --pages 20     # Scan 20 pages per category
 *   npx tsx scripts/audit-coverage.ts --ingest 50    # Also ingest up to 50 missing titles into DB
 */

import 'dotenv/config';
import { initSchema } from '../lib/db/schema';
import { auditSiteCoverage, ingestMissingCoverageTitles } from '../lib/pipeline/coverage';

async function main() {
  await initSchema();
  const args = process.argv.slice(2);
  const pagesIdx = args.indexOf('--pages');
  const ingestIdx = args.indexOf('--ingest');

  const pages = pagesIdx !== -1 ? parseInt(args[pagesIdx + 1], 10) : 10;
  const maxIngest = ingestIdx !== -1 ? parseInt(args[ingestIdx + 1], 10) : 0;

  console.log(`🔍 Auditing 4KHDHub Asian categories (${pages} pages/category)...`);
  const report = await auditSiteCoverage({ maxPagesPerCategory: pages });

  console.log('\n📊 Category Breakdown:');
  console.table(report.categories);
  console.log(`Total unique on 4KHDHub: ${report.totalUniqueOnSite}`);
  console.log(`Already in DB:           ${report.alreadyInDb}`);
  console.log(`Missing from DB:         ${report.missingCount}`);

  if (report.missingTitles.length > 0) {
    console.log('\n📋 Missing Titles (first 30):');
    for (const item of report.missingTitles.slice(0, 30)) {
      console.log(`  - [${item.category}] ${item.title} (${item.slug})`);
    }
  }

  if (maxIngest > 0 && report.missingTitles.length > 0) {
    console.log(`\n🚀 Ingesting up to ${maxIngest} missing titles...`);
    const res = await ingestMissingCoverageTitles(report.missingTitles, { maxIngest });
    console.log('Ingest summary:', res);
  }
}

main().catch((err) => {
  console.error('Coverage audit failed:', err);
  process.exit(1);
});
