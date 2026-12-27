import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { geminiJson, geminiKey } from '@/lib/ai';
import { readSms, setListening } from '@/lib/assistant';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/*
 * העוזר האישי של השלט הרחוק. הקריאות מגיעות דרך אפליקציית המזכירות (x-exits-key = EXITS_API_KEY).
 * POST { op: 'status' } · { op: 'ai', prompt, schema, audio?, mime? } → { out } · { op: 'inbox', limit? } · { op: 'listen', on }
 */
function allowed(req: Request) {
  const got = Buffer.from(req.headers.get('x-exits-key') || ''), want = Buffer.from(process.env.EXITS_API_KEY || '');
  return want.length > 0 && got.length === want.length && timingSafeEqual(got, want);
}
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request) {
  if (!allowed(req)) return json({ error: 'אין הרשאה' }, 403);
  const b = await req.json().catch(() => ({}));
  try {
    if (b.op === 'status') { const s = await readSms(1); return json({ ai: !!(await geminiKey().catch(() => '')), listening: s.on, seen: s.seen }); }
    if (b.op === 'inbox') return json(await readSms(Number(b.limit) || 60));
    if (b.op === 'listen') { await setListening(b.on === true); return json({ on: b.on === true }); }
    if (b.op === 'ai') {
      const prompt = String(b.prompt || ''), audio = String(b.audio || '');
      if (!prompt || prompt.length > 12_000 || !b.schema || typeof b.schema !== 'object') return json({ error: 'בקשה לא תקינה' }, 400);
      if (audio.length > 4_000_000) return json({ error: 'ההקלטה ארוכה מדי' }, 413);
      const out = await geminiJson(prompt, b.schema, audio, String(b.mime || ''));
      return out === null ? json({ error: 'אין מפתח Gemini בביקורת' }, 409) : json({ out });
    }
    return json({ error: 'פעולה לא מוכרת' }, 400);
  } catch (e) { return json({ error: (e as Error).message }, 502); }
}
