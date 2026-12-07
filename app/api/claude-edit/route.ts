// כפתור Claude הצף (למנהלים בלבד): הבקשה עוברת לשירותי המזכירות, שמפעילים את Claude על האפליקציה הזו.
import { handler, body, HttpError } from '@/lib/http';

export const dynamic = 'force-dynamic';
const hub = () => {
  const url = (process.env.MAZKIRUT_URL || '').replace(/\/$/, ''), key = process.env.EXITS_API_KEY || '';
  return url && key ? { url: `${url}/api/claude-edit/relay`, key } : null;
};

export const GET = handler(async () => {
  const h = hub();
  if (!h) return { ready: false };
  const r = await fetch(h.url, { headers: { 'x-exits-key': h.key }, cache: 'no-store' }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => ({})) : {};
  return { ready: !!j.ready };
}, { admin: true });

export const POST = handler(async (req, user) => {
  const h = hub();
  if (!h) throw new HttpError(409, 'חסר חיבור לשירותי המזכירות (MAZKIRUT_URL / EXITS_API_KEY)');
  const b = await body<{ text?: string; page?: string; device?: string; width?: number }>(req);
  let r: Response;
  try {
    r = await fetch(h.url, { method: 'POST', headers: { 'x-exits-key': h.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: b.text, page: b.page, device: b.device, width: b.width, by: user.email || user.name }) });
  } catch (e) { throw new HttpError(502, 'אין חיבור לשירותי המזכירות: ' + (e as Error).message); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(r.status, j.error || 'השליחה נכשלה');
  return j;
}, { admin: true });
