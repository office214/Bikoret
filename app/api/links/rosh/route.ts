import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { roshToken } from '@/lib/reviews';

export const dynamic = 'force-dynamic';

/**
 * הקישור הנוכחי למסך ראש הישיבה — למילג'אנה (הקובייה "תוצאות ביקורת" של הרב ניר), כדי שהחלפת הקישור כאן תתעדכן שם לבד.
 * מוגן במפתח משותף LINKS_API_KEY (כותרת x-links-key).
 */
export async function GET(req: Request) {
  const key = process.env.LINKS_API_KEY || '';
  const got = Buffer.from(req.headers.get('x-links-key') || ''), want = Buffer.from(key);
  if (!key || got.length !== want.length || !timingSafeEqual(got, want)) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 });
  const t = await roshToken(false, 'system');
  return NextResponse.json({ url: t ? `${new URL(req.url).origin}/rosh/${t}` : '' }, { headers: { 'cache-control': 'no-store' } });
}
