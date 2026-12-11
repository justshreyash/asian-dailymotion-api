import { NextRequest, NextResponse } from 'next/server';
import { uploadEligibleToTurbovio } from '../../../../lib/pipeline/turbovio-upload';
import { TurbovioClient } from '../../../../lib/turbovio/client';
import { verifyAdminRequest } from '../../../../lib/auth';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

export async function GET(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  try {
    const turbovio = new TurbovioClient();
    const files = await turbovio.listFiles(1, 10);

    return NextResponse.json({
      status: 'ok',
      folder: turbovio.getFolder(),
      totalFiles: files.total,
      recentFiles: files.items,
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(request: NextRequest) {
  if (!verifyAdminRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const limit = body.limit ? parseInt(body.limit, 10) : (body.all ? undefined : 1);
    const videoIds = Array.isArray(body.videoIds) ? body.videoIds : undefined;

    const result = await uploadEligibleToTurbovio({
      limit,
      videoIds,
    });

    return NextResponse.json({
      status: 'success',
      result,
    }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
