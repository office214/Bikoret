import { body, handler, HttpError } from '@/lib/http';
import { sendReviewSms } from '@/lib/reviews';
import { cancelScheduledSms, scheduleSms } from '@/lib/smsSchedule';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

export const POST = handler<Ctx>(async (req, user, { params }) => {
  const b = await body<{ kind: string; force?: boolean; at?: string }>(req);
  if (b.kind !== 'start' && b.kind !== 'noanswer') throw new HttpError(400, 'סוג הודעה לא תקין');
  // "לא ענו" בשעה שנבחרה — נשמר ונשלח בזמן (גם כשהאפליקציה סגורה)
  if (b.at) {
    if (b.kind !== 'noanswer') throw new HttpError(400, 'תזמון רק להודעת "לא ענו"');
    return scheduleSms(Number((await params).id), b.at, user.email);
  }
  return sendReviewSms(Number((await params).id), b.kind, !!b.force, user.email);
});

/** ביטול SMS מתוזמן */
export const DELETE = handler<Ctx>(async (_req, user, { params }) => cancelScheduledSms(Number((await params).id), user.email));
