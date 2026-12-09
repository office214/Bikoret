import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { handleInbound } from '@/lib/inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

/*
 * תשובת וואטסאפ של תלמיד, ישר מהחיבור של אפליקציית המזכירות לוואטסאפ (בלי אפליקציית ההעברה בטלפון).
 * המזכירות שולחת לכאן רק הודעות מהמספרים של התלמידים בביקורת הפנימית הפתוחה (כותרת x-exits-key = EXITS_API_KEY).
 */
const same = (a: string | null, b: string | undefined) => { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return !!b && x.length === y.length && timingSafeEqual(x, y); };

export async function POST(req: Request) {
  if (!same(req.headers.get('x-exits-key'), process.env.EXITS_API_KEY)) return NextResponse.json({ ok: false }, { status: 403 });
  const o = await req.json().catch(() => ({})) as { from?: string; text?: string; name?: string; at?: number };
  if (!o.from || !o.text) return NextResponse.json({ ok: false, error: 'חסר שולח או טקסט' }, { status: 400 });
  try {
    const r = await handleInbound(String(o.from), String(o.text), { channel: 'whatsapp', name: o.name || '', at: Number(o.at) || undefined });
    console.info('[inbound-wa] direct', r.result, r.status ?? '');   // בלי תוכן ובלי מספר
    return NextResponse.json({ ok: true, result: r.result });
  } catch (e) {
    console.error('[inbound-wa]', e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
