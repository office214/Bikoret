import { body, handler, HttpError } from '@/lib/http';
import { after } from 'next/server';
import { bridgeSeen, resolveReply, reviewReplies } from '@/lib/inbound';
import { pingWaListen } from '@/lib/waListen';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };

const ALLOWED = ['נוכח', 'בישוב', 'חסר', 'נרשם'];

/** תשובות ה-SMS שהגיעו בביקורת הזו */
export const GET = handler<Ctx>(async (_req, _user, { params }) => {
  const id = Number((await params).id);
  // while the screen is open: WhatsApp replies read straight through the secretariat app's WhatsApp link
  after(() => pingWaListen(id).catch((e) => console.warn('[wa-listen]', e instanceof Error ? e.message : e)));
  return { replies: await reviewReplies(id), bridge: await bridgeSeen() };
});

/** תשובה לא ברורה: מה לסמן (status) או להתעלם (status ריק) */
export const POST = handler<Ctx>(async (req, user) => {
  const b = await body<{ id?: number; status?: string | null }>(req);
  if (!b.id) throw new HttpError(400, 'חסרה הודעה');
  if (b.status && !ALLOWED.includes(b.status)) throw new HttpError(400, 'סטטוס לא תקין');
  try {
    await resolveReply(Number(b.id), b.status || null, user.email);
  }
  catch (e) { throw new HttpError(409, e instanceof Error ? e.message : String(e)); }
  return { ok: true };
});
