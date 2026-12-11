import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/auth';
import { auditSiteCoverage, ingestMissingCoverageTitles } from '@/lib/pipeline/coverage';
import { initSchema } from '@/lib/db/schema';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export async function GET(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  try {
    await initSchema();
    const { searchParams } = new URL(request.url);
    const pages = Math.min(25, Math.max(1, parseInt(searchParams.get('pages') || '5', 10)));
    const report = await auditSiteCoverage({ maxPagesPerCategory: pages });
    return NextResponse.json(report, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

export async function POST(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  try {
    await initSchema();
    const body = await request.json().catch(() => ({}));
    const pages = Math.min(25, Math.max(1, parseInt(body.pages || '5', 10)));
    const maxIngest = Math.min(100, Math.max(1, parseInt(body.maxIngest || '25', 10)));

    const report = await auditSiteCoverage({ maxPagesPerCategory: pages });
    const ingestResult = await ingestMissingCoverageTitles(report.missingTitles, { maxIngest });

    return NextResponse.json({
      success: true,
      report: {
        totalUniqueOnSite: report.totalUniqueOnSite,
        alreadyInDb: report.alreadyInDb,
        missingCount: report.missingCount,
        categories: report.categories,
      },
      ingestResult,
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}
