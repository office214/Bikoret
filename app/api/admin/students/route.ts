import { body, handler, HttpError } from '@/lib/http';
import { audit } from '@/lib/db';
import { readCentralStudents, reviewReason, setStudyStatus, statusKind, normId } from '@/lib/students';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const norm = (s: string) => s.replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

/** חיפוש תלמיד במסד המרכזי (שם או ת"ז) — מה מצבו, והאם הוא נכלל בביקורת ולמה לא */
export const GET = handler(async (req) => {
  const q = norm(new URL(req.url).searchParams.get('q') || '');
  const all = await readCentralStudents();
  const statuses = [...new Set(all.map((s) => s.studyStatus).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'))
    .map((v) => ({ value: v, counts: !!statusKind(v) }));
  if (q.length < 2) return { students: [], statuses };
  const words = q.split(' ');
  const students = all.filter((s) => {
    const hay = norm(`${s.lastName} ${s.firstName} ${s.firstName} ${s.lastName} ${s.id}`);
    return words.every((w) => hay.includes(w));
  }).slice(0, 12).map((s) => ({ id: s.id, row: s.row, name: `${s.firstName} ${s.lastName}`.trim(), talmud: s.talmud, studyStatus: s.studyStatus, reason: reviewReason(s) }));
  return { students, statuses };
}, { admin: true });

/** שינוי מצב הלימודים במסד המרכזי (נכתב ישר לגוגל שיטס — משפיע על כל האפליקציות) */
export const POST = handler(async (req, user) => {
  const b = await body<{ id?: string; row?: number; studyStatus?: string; name?: string }>(req);
  if (!b.id || !b.row || !b.studyStatus) throw new HttpError(400, 'חסרים פרטים');
  try {
    const { before } = await setStudyStatus(normId(b.id), Number(b.row), b.studyStatus);
    await audit(user.email, 'student-status', { row: b.row, from: before, to: b.studyStatus });
    return { ok: true, before };
  } catch (e) {
    throw new HttpError(e instanceof Error && /הרשאת/.test(e.message) ? 403 : 400, e instanceof Error ? e.message : String(e));
  }
}, { admin: true });
