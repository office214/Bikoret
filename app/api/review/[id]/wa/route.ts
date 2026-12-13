import { after } from 'next/server';
import { body, handler, HttpError } from '@/lib/http';
import { trySendPush } from '@/lib/push';
import { db, audit } from '@/lib/db';
import { smsText } from '@/lib/sms';
import { roshToken, SMS_TEST_KEY } from '@/lib/reviews';
import { getSetting } from '@/lib/secure';
import { greeting, normalizePhone, relaySend, waDirect, waGroup, waRecipients } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // השליחה ממשיכה ברקע אחרי התשובה (after) — אפליקציית המזכירות מרווחת בין הודעות
type Ctx = { params: Promise<{ id: string }> };

const typeLabel = (t: string) => t.replace(/^חיצונית/, 'ביקורת אמת').replace(/^פנימית$/, 'ביקורת פנימית');

/**
 * וואטסאפ ישיר לביקורת:
 *  kind 'group'  — הודעת פתיחת הביקורת לקבוצה שנבחרה בהגדרות
 *  kind 'update' — אחרי הסגירה: הודעה אישית לנמען אחד (index), עם הסיכום והקישור למסך ראש הישיבה.
 * הנמענים נשלחים אחד-אחד מהמסך; אפליקציית המזכירות מרווחת ביניהם כמה שניות.
 * מצב בדיקה (של ה-SMS) חל גם כאן: כל הודעה הולכת רק למספר הבדיקה, עם ציון למי הייתה אמורה להגיע.
 */
export const POST = handler<Ctx>(async (req, user, { params }) => {
  if (!waDirect()) throw new HttpError(409, 'וואטסאפ ישיר לא מוגדר');
  const id = Number((await params).id);
  const b = await body<{ kind?: 'group' | 'update' | 'updates'; index?: number }>(req);
  const sql = await db();
  const [r] = await sql`select number, type, date_heb, time, pct::float as pct, passed, chaser, lo_ana, nirsham, bishuv, status from reviews where id = ${id}`;
  if (!r) throw new HttpError(404, 'הביקורת לא נמצאה');
  const testPhone = normalizePhone(String((await getSetting(SMS_TEST_KEY)) || ''));
  const testNote = (who: string) => `🧪 מצב בדיקה – ההודעה הייתה אמורה להגיע אל: ${who}\n\n`;

  if (b.kind === 'group') {
    const g = await waGroup();
    if (!g) throw new HttpError(409, 'עוד לא נבחרה קבוצת וואטסאפ (ניהול ← מסך ראש הישיבה)');
    const text = smsText('start', 'HE', r.type, r.time, false);
    // התשובה חוזרת רק כשההודעה באמת יצאה (או נכשלה) — המסך מחכה כמה שניות ואז ממשיך ברקע ומציג ✓ כשהיא יוצאת.
    // אם נכשל — גם התראה לטלפון של המזכירות (למקרה שהמסך כבר נסגר)
    try {
      if (testPhone) await relaySend({ phone: testPhone }, testNote(`הקבוצה "${g.name}"`) + text, 'ביקורת – בדיקה');
      else await relaySend({ group: g.id }, text, `ביקורת – ${g.name}`);
      await audit(user.email, testPhone ? 'wa-group-test' : 'wa-group-sent', { reviewId: id, group: g.name });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await audit(user.email, 'wa-group-failed', { reviewId: id, group: g.name, error: msg });
      after(() => trySendPush('admin', { title: 'ההודעה לקבוצת הוואטסאפ לא נשלחה', body: `${msg}\nאפשר לשלוח ידנית מהאפליקציה`, url: '/', tag: `wa-group-${id}` }));
      throw new HttpError(502, msg);
    }
    return { ok: true, sent: true, group: g.name, test: testPhone || undefined };
  }

  if (r.status !== 'closed') throw new HttpError(409, 'הביקורת עוד לא נסגרה');
  const list = await waRecipients();
  const pct = r.pct === null ? '' : `נוכחות ${Math.round(r.pct * 1000) / 10}%`;
  const result = r.passed === null ? '' : r.passed ? 'עובר ✓' : 'נכשל ✗';
  const token = await roshToken(false, user.email);
  const origin = new URL(req.url).origin;
  const sendOne = async (x: (typeof list)[number]) => {
    const phone = normalizePhone(x.phone);
    if (!phone) throw new Error(`אין מספר טלפון ל${x.name || 'נמען'} (ניהול ← מסך ראש הישיבה)`);
    const lines = [
      greeting(x, r.number),
      '',
      `${typeLabel(r.type)} · ${r.date_heb} ${r.time}${pct || result ? ' — ' + [pct, result].filter(Boolean).join(' · ') : ''}`,
      `חסר ${r.chaser} · לא ענה ${r.lo_ana} · נרשם ${r.nirsham} · בישוב ${r.bishuv}`,
      ...(token ? ['', `${origin}/rosh/${token}`] : []),
    ];
    if (testPhone) await relaySend({ phone: testPhone }, testNote(x.name || phone) + lines.join('\n'), `${x.name} – בדיקה`);
    else await relaySend({ phone }, lines.join('\n'), x.name);
    await audit(user.email, testPhone ? 'wa-update-test' : 'wa-update-sent', { reviewId: id, number: r.number, to: x.name });
  };

  // כל הנמענים בבת אחת — ברקע. המסך חוזר מיד; אפליקציית המזכירות שולחת אחד-אחד עם הפסקה ביניהם.
  // אם משהו נכשל — התראה לטלפון של המזכירות.
  if (b.kind === 'updates') {
    const todo = list.filter((x) => normalizePhone(x.phone));
    if (!todo.length) throw new HttpError(400, 'אין מספרי טלפון לנמענים (ניהול ← מסך ראש הישיבה)');
    after(async () => {
      const failed: string[] = [];
      for (const x of todo) {
        try { await sendOne(x); }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          failed.push(`${x.name}: ${msg}`);
          await audit(user.email, 'wa-update-failed', { reviewId: id, number: r.number, to: x.name, error: msg });
        }
      }
      if (failed.length) await trySendPush('admin', { title: `עדכון ביקורת #${r.number} בוואטסאפ לא נשלח לכולם`, body: `${failed.join('\n')}\nאפשר לשלוח ידנית מהאפליקציה`, url: '/', tag: `wa-update-${id}` });
    });
    return { ok: true, queued: todo.map((x) => x.name), test: testPhone || undefined };
  }

  const x = list[Number(b.index)];
  if (!x) throw new HttpError(400, 'נמען לא קיים');
  try { await sendOne(x); }
  catch (e) { throw new HttpError(502, e instanceof Error ? e.message : String(e)); }
  return { ok: true, test: testPhone || undefined };
});

/** מה מוגדר: וואטסאפ ישיר, שם הקבוצה */
export const GET = handler<Ctx>(async () => {
  const g = await waGroup();
  return { direct: waDirect(), group: g?.name || null, test: normalizePhone(String((await getSetting(SMS_TEST_KEY)) || '')) || null };
});
