import { body, handler, HttpError } from '@/lib/http';
import { after } from 'next/server';
import { aiQueued, drainAi, refineNote, resolveReply, reviewReplies } from '@/lib/inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
type Ctx = { params: Promise<{ id: string }> };

const ALLOWED = ['נוכח', 'בישוב', 'חסר', 'נרשם'];

/** תשובות ה-SMS שהגיעו בביקורת הזו */
export const GET = handler<Ctx>(async (_req, _user, { params }) => {
  const id = Number((await params).id);
  // מסך הביקורת פתוח ויש תשובות בתור ל-Gemini — ממשיכים לרוקן אותו (רק מנקה אחד בכל פעם; ראו drainAi)
  if (await aiQueued(id).catch(() => false)) after(() => drainAi(25_000).catch((e) => console.warn('[ai-queue]', e)));
  return { replies: await reviewReplies(id) };
});

/** תשובה לא ברורה: מה לסמן (status) או להתעלם (status ריק) */
export const POST = handler<Ctx>(async (req, user) => {
  const b = await body<{ id?: number; status?: string | null }>(req);
  if (!b.id) throw new HttpError(400, 'חסרה הודעה');
  if (b.status && !ALLOWED.includes(b.status)) throw new HttpError(400, 'סטטוס לא תקין');
  try {
    const later = await resolveReply(Number(b.id), b.status || null, user.email);
    if (later) after(() => refineNote(later).catch((e) => console.warn('[refine-note]', e)));
  }
  catch (e) { throw new HttpError(409, e instanceof Error ? e.message : String(e)); }
  return { ok: true };
});
