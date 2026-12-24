import { body, handler } from '@/lib/http';
import { cancelWaUpdates, pendingWaUpdates, scheduleWaUpdates } from '@/lib/waUpdates';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** עדכון בוואטסאפ אחרי הסגירה, בשעה שנבחרה (מרווחים בין הנמענים) */
export const POST = handler<Ctx>(async (req, user, { params }) => {
  const b = await body<{ at?: string }>(req);
  return scheduleWaUpdates(Number((await params).id), String(b.at || ''), user.email, new URL(req.url).origin);
});
export const GET = handler<Ctx>(async (_req, _user, { params }) => ({ pending: await pendingWaUpdates(Number((await params).id)) }));
export const DELETE = handler<Ctx>(async (_req, user, { params }) => cancelWaUpdates(Number((await params).id), user.email));
