// כפתור Claude הצף (למנהלים בלבד): הבקשה עוברת לשירותי המזכירות, שמפעילים את Claude על האפליקציה הזו.
import { handler, body, HttpError } from '@/lib/http';
import { geminiKey, transcribeAudio } from '@/lib/ai';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const hub = () => {
  const url = (process.env.MAZKIRUT_URL || '').replace(/\/$/, ''), key = process.env.EXITS_API_KEY || '';
  return url && key ? { url: `${url}/api/claude-edit/relay`, key } : null;
};

export const GET = handler(async () => {
  const voice = !!(await geminiKey().catch(() => ''));   // quiet recording, transcribed here
  const h = hub();
  if (!h) return { ready: false, voice };
  const r = await fetch(h.url, { headers: { 'x-exits-key': h.key }, cache: 'no-store' }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => ({})) : {};
  return { ready: !!j.ready, voice };
}, { admin: true });

export const POST = handler(async (req, user) => {
  const b = await body<{ text?: string; page?: string; device?: string; width?: number; action?: string; audio?: string; mime?: string; partial?: boolean }>(req);
  if (b.action === 'transcribe') {
    if (!b.audio || b.audio.length > 4_000_000) throw new HttpError(413, 'ההקלטה ארוכה מדי');
    const text = await transcribeAudio(b.audio, b.mime || '', !!b.partial).catch((e) => { throw new HttpError(502, (e as Error).message); });
    if (text === null) throw new HttpError(409, 'התמלול לא מוגדר (אין מפתח Gemini)');
    return { text };
  }
  const h = hub();
  if (!h) throw new HttpError(409, 'חסר חיבור לשירותי המזכירות (MAZKIRUT_URL / EXITS_API_KEY)');
  let r: Response;
  try {
    r = await fetch(h.url, { method: 'POST', headers: { 'x-exits-key': h.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: b.text, page: b.page, device: b.device, width: b.width, by: user.email || user.name }) });
  } catch (e) { throw new HttpError(502, 'אין חיבור לשירותי המזכירות: ' + (e as Error).message); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(r.status, j.error || 'השליחה נכשלה');
  return j;
}, { admin: true });
