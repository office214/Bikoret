// יומן בקשות: הבקשות ומצבן נמצאים ב-requests-log.json (Claude כותב אותו עם כל שינוי).
// כאן נשמרת רק התשובה להמלצה – והמלצה שאושרה עוברת מיד ל-Claude (דרך שירותי המזכירות).
import log from '@/requests-log.json';
import { handler, body, HttpError } from '@/lib/http';
import { getSetting, setSetting } from '@/lib/secure';

export const dynamic = 'force-dynamic';
type Answer = { yes: boolean; at: number; by: string; sent: boolean };
type Entry = { id?: string; at: string; status: string; text: string; more?: string };
const KEY = 'requests_log_answers';
const read = async (): Promise<Record<string, Answer>> => { try { return JSON.parse((await getSetting(KEY)) || '{}'); } catch { return {}; } };

export const GET = handler(async () => ({ answers: await read() }), { admin: true });

export const POST = handler(async (req, user) => {
  const { id, yes } = await body<{ id?: string; yes?: boolean }>(req);
  const it = (log as Entry[]).find((x) => x.id && x.id === id && x.status === 'suggest');
  if (!it || !id) throw new HttpError(404, 'ההמלצה לא נמצאה (אולי כבר טופלה)');
  const by = user.email || user.name || '';
  let sent = false, error = '';
  if (yes) {
    const url = (process.env.MAZKIRUT_URL || '').replace(/\/$/, ''), key = process.env.EXITS_API_KEY || '';
    if (!url || !key) error = 'חסר חיבור לשירותי המזכירות';
    else {
      try {
        const r = await fetch(`${url}/api/claude-edit/relay`, { method: 'POST', headers: { 'x-exits-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ page: '/ (ניהול → יומן בקשות)', device: 'desktop', by,
            text: `המלצה שאושרה ביומן הבקשות (id: ${it.id}) – לבצע:\n${it.text}\n${it.more || ''}\n\nבסיום: ב-requests-log.json לשנות את השורה עם "id": "${it.id}" ל-"status": "done" (או "failed" עם הסבר ב-more), ולדחוף.` }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) sent = true; else error = j.error || `שגיאה ${r.status}`;
      } catch (e) { error = 'אין חיבור לשירותי המזכירות: ' + (e as Error).message; }
    }
  }
  const answers = await read();
  answers[id] = { yes: !!yes, at: Date.now(), by, sent };
  await setSetting(KEY, JSON.stringify(answers), by);
  return { ok: true, sent, error };
}, { admin: true });
