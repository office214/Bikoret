import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** הגרסה שרצה עכשיו בשרת — האפליקציה משווה לגרסה שנטענה אצלה */
export function GET() {
  return NextResponse.json({ v: (process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 12) }, { headers: { 'Cache-Control': 'no-store' } });
}
