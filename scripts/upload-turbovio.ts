/**
 * Run Turbovio Video Fallback Pipeline (strictly for videos that cannot go to Dailymotion)
 *
 *   npx tsx scripts/upload-turbovio.ts --limit 1     # Test with 1 video
 *   npx tsx scripts/upload-turbovio.ts --all         # Upload all ineligible/takedown/blacklisted videos
 *   npx tsx scripts/upload-turbovio.ts --video 82    # Upload specific eligible video by DB ID
 */

import 'dotenv/config';
import { uploadEligibleToTurbovio } from '../lib/pipeline/turbovio-upload';

async function main() {
  const args = process.argv.slice(2);
  const limitIdx = args.indexOf('--limit');
  const videoIdx = args.indexOf('--video');
  const all = args.includes('--all');
  const dryRun = args.includes('--dry-run');

  const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : (all ? undefined : 5);
  const videoIds = videoIdx !== -1 ? [parseInt(args[videoIdx + 1], 10)] : undefined;

  const result = await uploadEligibleToTurbovio({ limit, videoIds, dryRun });
  console.log('Turbovio pipeline summary:', JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error('Turbovio pipeline failed:', err);
  process.exit(1);
});
