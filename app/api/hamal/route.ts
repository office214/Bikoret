import { NextResponse } from 'next/server';
import { HttpError } from '@/lib/http';
import { HAMAL_COOKIE, hamalAct, hamalList, hamalAdminLogin, hamalLogin, hamalStats, hamalTest, hamalUser } from '@/lib/hamal';

export const dynamic = 'force-dynamic';

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (e: unknown) => {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  console.error(e);
  return json({ error: 'שגיאה' }, 500);
};

/** החמ"ל: מי עוד לא נמצא (רק למי שנכנס עם ת"ז) */
export async function GET() {
  try {
    const u = await hamalUser();
    if (!u) return json({ in: false, test: await hamalTest() });
    return json({ in: true, test: await hamalTest(), me: { id: u.sid, name: u.name }, review: { id: u.rid, time: u.review.time, date: u.review.date_heb }, stats: await hamalStats(u.rid), list: await hamalList(u.rid) });
  } catch (e) { return fail(e); }
}

/** כניסה (login) / יציאה (logout) / אני מתקשר (claim) / מה הוא אמר (report) / ביטול (release) */
export async function POST(req: Request) {
  try {
    const b = (await req.json().catch(() => ({}))) as { action?: string; id?: string; pw?: string; state?: string; note?: string };
    if (b.action === 'login' || b.action === 'admin') {
      const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
      const { token, name } = b.action === 'admin' ? await hamalAdminLogin(String(b.pw || ''), ip) : await hamalLogin(String(b.id || ''), ip);
      const res = json({ ok: true, name });
      res.cookies.set(HAMAL_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 8 * 3600 });
      return res;
    }
    if (b.action === 'logout') {
      const res = json({ ok: true });
      res.cookies.delete(HAMAL_COOKIE);
      return res;
    }
    const u = await hamalUser();
    if (!u) return json({ error: 'הכניסה פגה — היכנסו שוב עם מספר הזהות', out: true }, 401);
    return json(await hamalAct(u, { action: b.action || '', id: b.id, state: b.state, note: b.note }));
  } catch (e) { return fail(e); }
}
