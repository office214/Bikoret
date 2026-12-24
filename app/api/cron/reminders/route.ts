import { NextResponse } from 'next/server';
import { sendDueReminders } from '@/lib/requests';
import { runDueSms } from '@/lib/smsSchedule';
import { runDueWaUpdates } from '@/lib/waUpdates';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/*
 * בדיקה תקופתית של תזכורות (נקראת מבחוץ כל כמה דקות, וגם בכל טעינה של האפליקציה).
 * אין כאן מידע ואין פעולה מסוכנת: רק שולח תזכורות שהגיע זמנן, וכל אחת פעם אחת בלבד.
 */
export async function GET() {
  try {
    const sms = await runDueSms(true).catch((e) => { console.error('[sms-schedule]', e); return 0; });
    await runDueWaUpdates(true).catch((e) => console.error('[wa-schedule]', e));
    return NextResponse.json({ sent: await sendDueReminders(true), sms }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: 'שגיאה' }, { status: 500 });
  }
}
