import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { handleInbound, inboundKey, noteBridge, openWindow } from '@/lib/inbound';
import { keepSms, listening } from '@/lib/assistant';

export const dynamic = 'force-dynamic';
export const maxDuration = 15; // בלי Gemini בזמן אמת — עונה לטלפון מיד

/*
 * כאן אפליקציית ההעברה בטלפון של המזכירות שולחת כל SMS נכנס.
 * הכתובת כוללת מפתח סודי (?k=...) — בלעדיו לא מתקבל כלום.
 * מקבל JSON או טופס, בשמות השדות הנפוצים של אפליקציות העברה: from/sender/phone + text/message/body.
 */
async function authorized(req: Request) {
  const want = await inboundKey(false, 'system');
  const got = new URL(req.url).searchParams.get('k') || req.headers.get('x-key') || '';
  if (!want || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) { const v = o[k]; if (v !== undefined && v !== null && String(v).trim()) return String(v); }
  return '';
};

export async function POST(req: Request) {
  if (!(await authorized(req))) { console.warn('[inbound] bad key'); return NextResponse.json({ ok: false }, { status: 403 }); }
  let o: Record<string, unknown> = {};
  const type = req.headers.get('content-type') || '';
  const raw = await req.text().catch(() => '');
  try {
    if (type.includes('json') || raw.trim().startsWith('{')) o = JSON.parse(raw);
    else o = Object.fromEntries(new URLSearchParams(raw));
  } catch { o = {}; }
  const from = pick(o, ['from', 'sender', 'phone', 'number', 'phoneNumber', 'msisdn', 'originator', 'address', 'source']);
  const text = pick(o, ['text', 'message', 'body', 'content', 'msg', 'sms']);
  const channel = pick(o, ['channel']) === 'whatsapp' ? 'whatsapp' : 'sms';
  const name = pick(o, ['name']);
  // קריאה רטרואקטיבית: השעה המקורית של ההודעה (מילישניות), כדי שהסדר "החדשה גוברת" יישמר
  const at = Number(pick(o, ['at'])) || undefined;
  if (!from && !name) return NextResponse.json({ ok: false, error: 'חסר שולח' }, { status: 400 });
  // העוזר האישי: רק SMS, ורק כשהקריאה מופעלת בשלט הרחוק
  if (channel === 'sms') await keepSms(from, text, at).catch((e) => console.error('[assistant-sms]', e instanceof Error ? e.message : e));
  try {
    const r = await handleInbound(from, text, { channel, name, at });
    console.info('[inbound]', channel, at ? 'retro' : 'live', r.result, r.status ?? '');   // בלי תוכן ובלי מספר
    return NextResponse.json({ ok: true, result: r.result });
  } catch (e) {
    console.error('[inbound-sms]', e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

/**
 * בדיקה (מהדפדפן או מהאפליקציה בטלפון): הכתובת נכונה? והאם הקליטה פתוחה עכשיו?
 * האפליקציה של המזכירות שואלת כאן לפני כל העברה — מחוץ לחלון היא לא שולחת שום הודעה.
 */
export async function GET(req: Request) {
  if (!(await authorized(req))) { console.warn('[inbound-status] bad key'); return NextResponse.json({ ok: false }, { status: 403 }); }
  const [w, assistant] = await Promise.all([openWindow(), listening().catch(() => false)]);
  await noteBridge();
  console.info('[inbound-status]', w ? `open review ${w.id}` : assistant ? 'open assistant' : 'closed');
  return NextResponse.json({ ok: true, open: !!w || assistant, until: w?.until ?? null });
}
