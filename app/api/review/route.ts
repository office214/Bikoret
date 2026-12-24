import { body, handler } from '@/lib/http';
import { currentReview, prepareReview } from '@/lib/reviews';
import { markDoneNearNow } from '@/lib/requests';
import { after } from 'next/server';
import { runDueSms, scheduledSms } from '@/lib/smsSchedule';
import { runDueWaUpdates } from '@/lib/waUpdates';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = handler(async (req) => {
  const since = new URL(req.url).searchParams.get('since') || undefined;
  after(() => runDueSms().catch((e) => console.error('[sms-schedule]', e)));   // SMS מתוזמן שהגיע זמנו — אחרי התשובה
  after(() => runDueWaUpdates().catch((e) => console.error('[wa-schedule]', e)));
  const r = await currentReview(since);
  return { ...r, smsAt: r.review ? (await scheduledSms(r.review.id))?.at ?? null : null };
});

export const POST = handler(async (req, user) => {
  const b = await body<{ type: string; replace?: boolean }>(req);
  const res = await prepareReview(b.type, !!b.replace, user.email);
  await markDoneNearNow().catch(() => {}); // ביקורת שראש הישיבה ביקש — בוצעה
  return res;
});
