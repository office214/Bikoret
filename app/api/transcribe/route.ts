import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { geminiKey, transcribeAudio } from '@/lib/ai';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * תמלול קולי לכפתור Claude הצף של מילג'אנה ושירותי המזכירות (המפתח של Gemini נמצא כאן).
 * מוגן במפתח משותף: x-links-key (LINKS_API_KEY, מילג'אנה) או x-exits-key (EXITS_API_KEY, המזכירות).
 * GET → { ready } · POST { audio: base64, mime, partial? } → { text }
 */
function allowed(req: Request) {
  const ok = (h: string, env?: string) => {
    const got = Buffer.from(req.headers.get(h) || ''), want = Buffer.from(env || '');
    return !!env && got.length === want.length && timingSafeEqual(got, want);
  };
  return ok('x-links-key', process.env.LINKS_API_KEY) || ok('x-exits-key', process.env.EXITS_API_KEY);
}
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request) {
  if (!allowed(req)) return json({ error: 'אין הרשאה' }, 403);
  return json({ ready: !!(await geminiKey().catch(() => '')) });
}

export async function POST(req: Request) {
  if (!allowed(req)) return json({ error: 'אין הרשאה' }, 403);
  const b = await req.json().catch(() => ({}));
  const audio = String(b.audio || '');
  if (!audio) return json({ error: 'אין הקלטה' }, 400);
  if (audio.length > 4_000_000) return json({ error: 'ההקלטה ארוכה מדי' }, 413);
  try {
    const text = await transcribeAudio(audio, String(b.mime || ''), !!b.partial);
    if (text === null) return json({ error: 'התמלול לא מוגדר (אין מפתח Gemini בביקורת)' }, 409);
    return json({ text });
  } catch (e) { return json({ error: (e as Error).message }, 502); }
}
