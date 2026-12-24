import { config, NO_ANSWER, PRESENT_SUBS, REVIEW_TYPES, SESSIONS, STATUSES, type Status } from './config';
import { audit, db } from './db';
import { autoSession, hebrewDateShort, sessionForTime, timeHHmm } from './hebdate';
import { randomBytes, timingSafeEqual } from 'crypto';
import { getSetting, setSetting } from './secure';
import { HttpError } from './http';
import { readSheet } from './google';
import { normId, normText, readCentralStudents, selectForReview } from './students';
import { adminReport, groupText as groupTextOf, send019, smsSettings, smsText, toInternational972, validMobile, type SmsKind } from './sms';
import { hamalCalls } from './hamal';
import { relaySend, waDirect } from './whatsapp';
import { currentZman, parseHebDate, sameZman, zmanLabel, zmanOf } from './zman';

export type ReviewMeta = {
  id: number; number: number | null; status: 'open' | 'closed'; session: string; type: string;
  date_heb: string; time: string; created_at: string; created_by: string | null;
};

const isStatus = (s: string): s is Status => (STATUSES as readonly string[]).includes(s) || PRESENT_SUBS.includes(s);

/* ---------- ביקורת פתוחה ---------- */

export async function currentReview(since?: string) {
  const sql = await db();
  const [review] = await sql<ReviewMeta[]>`
    select id, number, status, session, type, date_heb, time, created_at, created_by
    from reviews where status = 'open'`;
  const smsTest = !!(await getSetting(SMS_TEST_KEY));
  if (!review) return { review: null, entries: [], full: true, now: new Date().toISOString(), smsTest, session: autoSession() };
  const full = !since || isNaN(Date.parse(since));
  const entries = full
    ? await sql`select student_id as id, last_name, first_name, status, note, updated_at, updated_by from entries where review_id = ${review.id} order by last_name, first_name`
    : await sql`select student_id as id, last_name, first_name, status, note, updated_at, updated_by from entries where review_id = ${review.id} and updated_at > ${since}`;
  const [{ now }] = await sql`select now() as now`;
  const groupText = groupTextOf('start', review.type, review.time);
  // ביקורת אמת: עדכוני החמ"ל (מי מתקשר למי ומה הוא אמר)
  const hamal = review.type.startsWith('חיצונית') ? await hamalCalls(review.id) : [];
  // ביקורת פנימית: מי כבר שלח תשובה (גם לא ברורה) — לא נספר בכפתור "לא ענו" ולא מקבל את ההודעה
  const replied = review.type.startsWith('חיצונית') ? [] : (await sql`
    select distinct student_id from sms_inbox where review_id = ${review.id} and student_id is not null and result not in ('duplicate', 'outside')`).map((r) => r.student_id as string);
  return { review, entries, full, now, smsTest, session: autoSession(), groupText, hamal, replied };
}

export const SMS_TEST_KEY = 'sms_test_phone';

export async function prepareReview(type: string, replace: boolean, user: string, session: string = autoSession()) {
  if (!(SESSIONS as readonly string[]).includes(session)) throw new HttpError(400, 'זמן ביקורת לא תקין');
  if (!(REVIEW_TYPES as readonly string[]).includes(type)) throw new HttpError(400, 'סוג ביקורת לא תקין');

  // קריאה מהמסד המרכזי לפני פתיחת הטרנזקציה — כדי לא להחזיק נעילה בזמן קריאה מגוגל
  const all = await readCentralStudents();
  const { picked, skipped } = selectForReview(all, session, type);
  if (!picked.length) throw new HttpError(400, 'לא נמצאו תלמידים לביקורת לפי הסינון');

  const sql = await db();
  const id = await sql.begin(async (tx) => {
    const [open] = await tx`select id from reviews where status = 'open' for update`;
    if (open) {
      if (!replace) throw new HttpError(409, 'כבר יש ביקורת פתוחה', { openId: open.id });
      await tx`delete from reviews where id = ${open.id}`;
    }
    const [r] = await tx`
      insert into reviews (status, session, type, date_heb, time, created_by)
      values ('open', ${session}, ${type}, ${hebrewDateShort()}, ${timeHHmm()}, ${user})
      returning id`;
    const rows = picked.map((s) => ({
      review_id: r.id, student_id: s.id, last_name: s.lastName, first_name: s.firstName,
      phone: s.phone, lang: s.lang, talmud: s.talmud, study_status: s.studyStatus,
      // ביקורת אמת: כולם מתחילים כ"חסר" (סטטוסים: נוכח / חסר / נרשם)
      status: type.startsWith('חיצונית') ? 'חסר' : NO_ANSWER, updated_by: user,
    }));
    for (let i = 0; i < rows.length; i += 500) await tx`insert into entries ${tx(rows.slice(i, i + 500))}`;
    return r.id as number;
  });
  await audit(user, 'prepare', { id, session, type, count: picked.length, skipped: skipped.length });
  return { id, count: picked.length, skipped };
}

export async function markStatus(reviewId: number, studentId: string, status: string, user: string) {
  if (!isStatus(status)) throw new HttpError(400, 'סטטוס לא תקין');
  const sql = await db();
  const rows = await sql`
    update entries e set status = ${status}, updated_at = clock_timestamp(), updated_by = ${user},
      note = case when ${status} = 'חסר' then e.note else '' end -- ההערה שייכת ל"חסר" בלבד
    from reviews r
    where e.review_id = ${reviewId} and e.student_id = ${normId(studentId)} and r.id = e.review_id and r.status = 'open'
    returning e.updated_at`;
  if (!rows.length) throw new HttpError(409, 'הביקורת נסגרה או שהתלמיד לא נמצא — רענן את המסך');
  return { updated_at: rows[0].updated_at };
}

/** "חסר" עם הערה קצרה (למה לא נכח). הערה ריקה מוחקת אותה. */
export async function markNote(reviewId: number, studentId: string, note: string, user: string) {
  const clean = normText(note).slice(0, 120);
  const sql = await db();
  const rows = await sql`
    update entries e set status = 'חסר', note = ${clean}, updated_at = clock_timestamp(), updated_by = ${user}
    from reviews r
    where e.review_id = ${reviewId} and e.student_id = ${normId(studentId)} and r.id = e.review_id and r.status = 'open'
    returning e.updated_at`;
  if (!rows.length) throw new HttpError(409, 'הביקורת נסגרה או שהתלמיד לא נמצא — רענן את המסך');
  return { updated_at: rows[0].updated_at, note: clean };
}

export async function markMany(reviewId: number, ids: string[], status: string, user: string) {
  if (!isStatus(status)) throw new HttpError(400, 'סטטוס לא תקין');
  const sql = await db();
  const clean = ids.map(normId).filter(Boolean);
  const rows = await sql`
    update entries e set status = ${status}, updated_at = clock_timestamp(), updated_by = ${user},
      note = case when ${status} = 'חסר' then e.note else '' end
    from reviews r
    where e.review_id = ${reviewId} and e.student_id = any(${clean}) and r.id = e.review_id and r.status = 'open'
    returning e.student_id`;
  return { updated: rows.length };
}

export async function updateMeta(reviewId: number, meta: { date_heb?: string; time?: string; type?: string }) {
  const sql = await db();
  const patch: Record<string, string> = {};
  if (meta.date_heb !== undefined) patch.date_heb = normText(meta.date_heb).slice(0, 40);
  if (meta.time !== undefined) {
    if (meta.time && !/^\d{1,2}:\d{2}$/.test(meta.time)) throw new HttpError(400, 'שעה לא תקינה');
    patch.time = meta.time;
  }
  if (meta.type !== undefined) {
    if (!(REVIEW_TYPES as readonly string[]).includes(meta.type)) throw new HttpError(400, 'סוג ביקורת לא תקין');
    patch.type = meta.type;
  }
  if (!Object.keys(patch).length) return;
  const rows = await sql`update reviews set ${sql(patch)} where id = ${reviewId} and status = 'open' returning id`;
  if (!rows.length) throw new HttpError(409, 'הביקורת כבר נסגרה');
  // הפכה לביקורת אמת: אין "לא ענה" — מי שעוד לא סומן נחשב "חסר"
  if (patch.type?.startsWith('חיצונית')) {
    await sql`update entries set status = 'חסר', updated_at = clock_timestamp() where review_id = ${reviewId} and status = ${NO_ANSWER}`;
  }
}

type Meta = { date_heb?: string; time?: string; type?: string };
export type ResyncDiff = {
  from: { session: string; type: string }; to: { session: string; type: string };
  kept: number; added: string[]; removed: string[]; removedMarked: string[];
};

/**
 * שמירת פרטי ביקורת פתוחה. אם השעה מעבירה אותה לחלק יום אחר (בוקר/צהריים) או שהסוג השתנה —
 * רשימת התלמידים אמורה להשתנות, ולכן:
 *  resync לא נשלח → לא שומרים כלום, מחזירים תצוגה מקדימה של השינוי כדי לשאול את המשתמש;
 *  'apply' → מסנכרנים: מי שבשתי הרשימות נשאר עם הסימון שלו, מי שלא שייך יוצא, חדשים נכנסים כ"לא ענה";
 *  'skip' → שומרים רק את הפרטים, בלי לגעת בתלמידים.
 */
export async function saveMeta(reviewId: number, meta: Meta, resync: 'apply' | 'skip' | undefined, user: string) {
  const sql = await db();
  const [r] = await sql<ReviewMeta[]>`select * from reviews where id = ${reviewId} and status = 'open'`;
  if (!r) throw new HttpError(409, 'הביקורת כבר נסגרה');
  if (meta.time && !/^\d{1,2}:\d{2}$/.test(meta.time)) throw new HttpError(400, 'שעה לא תקינה');
  if (meta.type !== undefined && !(REVIEW_TYPES as readonly string[]).includes(meta.type)) throw new HttpError(400, 'סוג ביקורת לא תקין');
  const to = { session: meta.time ? sessionForTime(meta.time) : r.session, type: meta.type ?? r.type };
  const changed = to.session !== r.session || to.type !== r.type;
  if (!changed || resync === 'skip') {
    await updateMeta(reviewId, meta);
    return { ok: true as const };
  }

  const all = await readCentralStudents();
  const { picked } = selectForReview(all, to.session, to.type);
  if (!picked.length) throw new HttpError(400, 'לא נמצאו תלמידים לפי הסינון החדש');

  const diffOf = (existing: { student_id: string; last_name: string; first_name: string; status: string }[]): ResyncDiff => {
    const want = new Set(picked.map((p) => p.id));
    const have = new Set(existing.map((e) => e.student_id));
    const gone = existing.filter((e) => !want.has(e.student_id));
    const name = (e: { last_name: string; first_name: string }) => `${e.last_name} ${e.first_name}`.trim();
    return {
      from: { session: r.session, type: r.type }, to,
      kept: existing.length - gone.length,
      added: picked.filter((p) => !have.has(p.id)).map((p) => `${p.lastName} ${p.firstName}`.trim()),
      removed: gone.map(name),
      removedMarked: gone.filter((e) => e.status !== NO_ANSWER).map((e) => `${name(e)} (${e.status})`),
    };
  };

  if (!resync) {
    const existing = await sql<{ student_id: string; last_name: string; first_name: string; status: string }[]>`
      select student_id, last_name, first_name, status from entries where review_id = ${reviewId}`;
    return { needsResync: true as const, diff: diffOf(existing) };
  }

  const diff = await sql.begin(async (tx) => {
    const [open] = await tx`select id from reviews where id = ${reviewId} and status = 'open' for update`;
    if (!open) throw new HttpError(409, 'הביקורת כבר נסגרה');
    const existing = await tx<{ student_id: string; last_name: string; first_name: string; status: string }[]>`
      select student_id, last_name, first_name, status from entries where review_id = ${reviewId}`;
    const d = diffOf(existing);
    const want = picked.map((p) => p.id);
    await tx`delete from entries where review_id = ${reviewId} and not (student_id = any(${want}))`;
    const have = new Set(existing.map((e) => e.student_id));
    const rows = picked.filter((p) => !have.has(p.id)).map((s) => ({
      review_id: reviewId, student_id: s.id, last_name: s.lastName, first_name: s.firstName,
      phone: s.phone, lang: s.lang, talmud: s.talmud, study_status: s.studyStatus,
      // ביקורת אמת: כולם מתחילים כ"חסר" (סטטוסים: נוכח / חסר / נרשם)
      status: to.type.startsWith('חיצונית') ? 'חסר' : NO_ANSWER, updated_by: user,
    }));
    for (let i = 0; i < rows.length; i += 500) await tx`insert into entries ${tx(rows.slice(i, i + 500))}`;
    await tx`update reviews set session = ${to.session} where id = ${reviewId}`;
    return d;
  });
  await updateMeta(reviewId, meta);
  await audit(user, 'resync', { reviewId, from: diff.from, to: diff.to, kept: diff.kept, added: diff.added.length, removed: diff.removed.length });
  return { ok: true as const, diff };
}

/** מחיקת ביקורת סגורה מהתוצאות (מנהלים בלבד). המספר שלה יתפנה אם היא האחרונה. */
export async function deleteClosedReview(reviewId: number, user: string) {
  const sql = await db();
  const res = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(872342)`; // אותה נעילה כמו סגירת ביקורת — מספור רציף
    const [r] = await tx`delete from reviews where id = ${reviewId} and status = 'closed' returning number, date_heb, total`;
    if (!r) throw new HttpError(404, 'הביקורת לא נמצאה');
    await tx`delete from sms_log where review_id = ${reviewId}`;
    // הביקורות שאחריה יורדות במספר אחד, כדי שהרצף יישמר (166 ← 165 וכו').
    // בשני שלבים דרך מספרים שליליים, כי המספר ייחודי ועדכון ישיר עלול להתנגש באמצע.
    let renumbered = 0;
    if (r.number !== null) {
      const moved = await tx`update reviews set number = -(number - 1) where number > ${r.number} returning id`;
      await tx`update reviews set number = -number where number < 0`;
      renumbered = moved.length;
    }
    return { number: r.number as number | null, date_heb: r.date_heb as string, total: r.total as number, renumbered };
  });
  await audit(user, 'delete-closed', { reviewId, number: res.number, date: res.date_heb, total: res.total, renumbered: res.renumbered });
  return { number: res.number, renumbered: res.renumbered };
}

/** מספרים חסרים ברצף הביקורות (בין הראשונה לאחרונה) */
export async function numberGaps(): Promise<number[]> {
  const sql = await db();
  const rows = await sql`
    select g::int as n from generate_series((select min(number) from reviews), (select max(number) from reviews)) g
    where not exists (select 1 from reviews where number = g) order by g`;
  return rows.map((r) => r.n as number);
}

/** סוגר חורים ברצף: כל ביקורת מקבלת את המספר הבא אחרי זו שלפניה (הסדר נשמר) */
export async function compactNumbers(user: string) {
  const sql = await db();
  const changed = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(872342)`;
    const [{ start }] = await tx`select min(number)::int as start from reviews`;
    if (start === null) return 0;
    // דרך מספרים שליליים — המספר ייחודי
    const moved = await tx`
      with seq as (select id, number, ${start}::int - 1 + row_number() over (order by number) as want from reviews where number is not null)
      update reviews r set number = -seq.want from seq where r.id = seq.id and seq.number <> seq.want returning r.id`;
    await tx`update reviews set number = -number where number < 0`;
    return moved.length;
  });
  await audit(user, 'compact-numbers', { changed });
  return { changed };
}

/**
 * בדיקה אוטומטית של רצף המספרים: לפני כל הצגה של תוצאות / הדפסה / מסך ראש הישיבה,
 * לכל היותר פעם בדקה לכל שרת. אם יש חור — מסדר מיד, בלי שמישהו יצטרך לעשות משהו.
 */
const gNum = globalThis as unknown as { __numCheckedAt?: number };
export async function ensureSequential() {
  if (gNum.__numCheckedAt && Date.now() - gNum.__numCheckedAt < 60_000) return;
  gNum.__numCheckedAt = Date.now();
  try {
    const sql = await db();
    const [{ gap }] = await sql`
      select exists (
        select 1 from (select number, lag(number) over (order by number) as prev from reviews where number is not null) x
        where number - prev <> 1
      ) as gap`;
    if (gap) await compactNumbers('אוטומטי');
  } catch (e) {
    gNum.__numCheckedAt = undefined;
    console.error('ensureSequential', e);
  }
}

export async function discardReview(reviewId: number, user: string) {
  const sql = await db();
  await sql`delete from reviews where id = ${reviewId} and status = 'open'`;
  await audit(user, 'discard', { reviewId });
}

export async function closeReview(reviewId: number, meta: { date_heb?: string; time?: string; type?: string }, user: string) {
  await updateMeta(reviewId, meta);
  const sql = await db();
  const result = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(872342)`; // מספור ביקורות רציף גם בסגירות מקבילות
    const [r] = await tx`select id from reviews where id = ${reviewId} and status = 'open' for update`;
    if (!r) throw new HttpError(409, 'הביקורת כבר נסגרה');
    const [c] = await tx`
      select count(*)::int as total,
        count(*) filter (where status = 'נוכח' or status = any(${PRESENT_SUBS as string[]}))::int as present, -- מילואים / אשפוז / חתונה נחשבים נוכח
        count(*) filter (where status = 'בישוב')::int as bishuv,
        count(*) filter (where status = 'חסר')::int as chaser,
        count(*) filter (where status = 'לא ענה')::int as lo_ana,
        count(*) filter (where status = 'נרשם')::int as nirsham
      from entries where review_id = ${reviewId}`;
    const pct = c.total ? (c.present + c.bishuv) / c.total : 0;
    const test = !!(await getSetting(SMS_TEST_KEY)); // נסגרה במצב בדיקה
    const [{ next }] = await tx`select greatest(coalesce(max(number), 0) + 1, ${config.firstReviewNumber}::int) as next from reviews`;
    const [done] = await tx`
      update reviews set status = 'closed', number = ${next}, total = ${c.total}, present = ${c.present},
        bishuv = ${c.bishuv}, chaser = ${c.chaser}, lo_ana = ${c.lo_ana}, nirsham = ${c.nirsham},
        pct = ${pct}, passed = ${pct >= config.passThreshold}, test = ${test}, closed_at = now(), closed_by = ${user}
      where id = ${reviewId} returning *`;
    return done;
  });
  await audit(user, 'close', { reviewId, number: result.number });
  return result;
}

/* ---------- SMS ---------- */

export async function sendReviewSms(reviewId: number, kind: SmsKind, force: boolean, user: string) {
  const sql = await db();
  const [review] = await sql<ReviewMeta[]>`select * from reviews where id = ${reviewId} and status = 'open'`;
  if (!review) throw new HttpError(409, 'אין ביקורת פתוחה');

  // הגנה מכפילות: אותו סוג הודעה לאותה ביקורת בתוך 3 דקות
  const [recent] = await sql`
    select created_at from sms_log where review_id = ${reviewId} and kind = ${kind}
    and created_at > now() - interval '3 minutes' order by created_at desc limit 1`;
  if (recent && !force) throw new HttpError(409, 'הודעה זו כבר נשלחה לפני פחות מ-3 דקות', { recent: recent.created_at });

  // הרשימה נבנית ברגע השליחה (גם בשליחה מתוזמנת): רק מי שעדיין "לא ענה" עכשיו. מי שכבר שלח תשובה בביקורת הזו —
  // גם תשובה לא ברורה שעוד ממתינה לאישור — לא מקבל "לא ענית".
  const replied = () => sql`exists (select 1 from sms_inbox i where i.review_id = ${reviewId} and i.student_id = entries.student_id and i.result not in ('duplicate', 'outside'))`;
  const [{ answered }] = await sql`select count(*)::int as answered from entries where review_id = ${reviewId} and status = ${NO_ANSWER} and ${replied()}`;
  const targets = await sql`
    select student_id, last_name, first_name, phone, lang from entries
    where review_id = ${reviewId} and (status = ${NO_ANSWER} or (${review.type.startsWith('חיצונית')} and status = 'חסר'))
      and not ${replied()}
    order by last_name, first_name`;
  // נוסח לקבוצת הוואטסאפ של הישיבה (עברית), נשלח ידנית מהטלפון
  // כמה ימים עברו מאז הביקורת (שעון ישראל) — להודעת "לא ענו" שנשלחת למחרת
  const [{ ago }] = await sql`select ((now() at time zone 'Asia/Jerusalem')::date - (${review.created_at}::timestamptz at time zone 'Asia/Jerusalem')::date)::int as ago`;
  const groupText = groupTextOf(kind, review.type, review.time, ago, review.date_heb);
  if (!targets.length) return { target: 0, sent: 0, missing: [], errors: [], groupText, answered };

  const settings = await smsSettings();
  const label = kind === 'start' ? 'סמס התחלה' : 'סמס לא ענו';
  const testPhone = await getSetting(SMS_TEST_KEY);
  const missing: string[] = [];
  const errors: string[] = [];
  const log: { review_id: number; kind: string; student_id: string; phone: string; ok: boolean; error: string | null; sent_by: string }[] = [];

  // קיבוץ לפי נוסח ההודעה (עברית/אנגלית) — בקשה אחת לכל קבוצה של עד 100 נמענים
  const groups = new Map<string, { id: string; name: string; first: string; en: boolean; phone: string }[]>();
  for (const t of targets) {
    const name = `${t.last_name} ${t.first_name}`.trim();
    const p = toInternational972(t.phone);
    if (!validMobile(p)) {
      missing.push(name);
      log.push({ review_id: reviewId, kind, student_id: t.student_id, phone: t.phone, ok: false, error: 'אין מספר נייד תקין', sent_by: user });
      continue;
    }
    const text = smsText(kind, t.lang, review.type, review.time, true, ago, review.date_heb);
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text)!.push({ id: t.student_id, name, first: t.first_name, en: /^en/i.test(t.lang || ''), phone: p });
  }

  // מצב בדיקה: כל נוסח נשלח פעם אחת למספר הבדיקה בלבד — לא לתלמידים
  if (testPhone) {
    const to = toInternational972(testPhone);
    let sentTest = 0;
    for (const [text, list] of groups) {
      const sample = `[בדיקה — היה נשלח ל-${list.length} תלמידים]\n${text}`;
      try {
        await send019(settings, [to], sample);
        sentTest++;
        await sql`insert into sms_log (review_id, kind, phone, ok, sent_by) values (${reviewId}, ${kind + '-test'}, ${to}, true, ${user})`;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(msg);
        await sql`insert into sms_log (review_id, kind, phone, ok, error, sent_by) values (${reviewId}, ${kind + '-test'}, ${to}, false, ${msg}, ${user})`;
      }
    }
    await audit(user, 'sms-test', { reviewId, kind, messages: sentTest, errors: errors.length });
    return { target: targets.length, sent: 0, missing, errors, test: { phone: testPhone, messages: sentTest }, groupText, answered };
  }

  await adminReport(`↖️ מתחיל ${label} | יעד: ${targets.length}`);
  // "לא ענו": למי שיש וואטסאפ — הודעה אישית בוואטסאפ ישיר (מהמספר של המזכירות); רק למי שאין לו, או כשהוואטסאפ לא זמין — SMS.
  // בטיחות החשבון קודם: המכסה היומית והמרווחים נאכפים בצד של המזכירות, מוגבלים בזמן לבקשה, ובכל תקלה עוברים ל-SMS
  let wa = 0, waAlready = 0, waNote = '';
  if (kind === 'noanswer' && waDirect()) {
    const t0 = Date.now();
    const got = new Set((await sql`select student_id from sms_log where review_id = ${reviewId} and kind = 'noanswer' and channel = 'whatsapp' and ok
      and created_at > now() - interval '2 hours'`).map((r) => String(r.student_id)));
    const waLog: typeof log = [];
    outer: for (const [text, list] of groups) {
      for (let i = list.length - 1; i >= 0; i--) {
        const c = list[i];
        if (got.has(c.id)) { list.splice(i, 1); waAlready++; continue; }   // כבר קיבל בוואטסאפ לאחרונה — לא שולחים שוב (ולא ב-SMS)
        if (Date.now() - t0 > 25_000) { waNote = 'מגבלת הזמן — השאר ב-SMS'; break outer; }
        const hi = (n: string) => `${c.en ? 'Hi' : 'שלום'} ${n}, ${text}`;
        try {
          try { await relaySend({ phone: c.phone }, hi(c.first || c.name), c.name, 15_000); }
          catch (e) { if (/אישית|אותו נוסח/.test(e instanceof Error ? e.message : '')) await relaySend({ phone: c.phone }, hi(c.name), c.name, 15_000); else throw e; }
          wa++; list.splice(i, 1);
          waLog.push({ review_id: reviewId, kind, student_id: c.id, phone: c.phone, ok: true, error: null, sent_by: user });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (/אין וואטסאפ/.test(msg)) continue;            // אין לו וואטסאפ — SMS
          waNote = msg.slice(0, 120);                          // מכסה / לא מחובר / תקלה — מפסיקים וואטסאפ, השאר ב-SMS
          break outer;
        }
      }
    }
    for (const r of waLog) await sql`insert into sms_log ${sql({ ...r, channel: 'whatsapp' })}`;
  }
  let sent = 0;
  for (const [text, list] of groups) {
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100);
      try {
        await send019(settings, chunk.map((c) => c.phone), text);
        sent += chunk.length;
        chunk.forEach((c) => log.push({ review_id: reviewId, kind, student_id: c.id, phone: c.phone, ok: true, error: null, sent_by: user }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(`${chunk.length} נמענים: ${msg}`);
        chunk.forEach((c) => log.push({ review_id: reviewId, kind, student_id: c.id, phone: c.phone, ok: false, error: msg, sent_by: user }));
      }
    }
  }
  for (let i = 0; i < log.length; i += 500) await sql`insert into sms_log ${sql(log.slice(i, i + 500))}`;
  await adminReport(`${kind === 'start' ? '🟢' : '🔴'} דוח ${label}:\nנשלחו ב-SMS: ${sent}\n${wa ? `נשלחו בוואטסאפ: ${wa}\n` : ''}דולגו (חסר טלפון): ${missing.length}\n` +
    (errors.length ? `\nשגיאות:\n- ${errors.join('\n- ')}` : '\nללא שגיאות ✅'));
  await audit(user, 'sms', { reviewId, kind, sent, wa, missing: missing.length, errors: errors.length });
  return { target: targets.length, sent, wa, waAlready, waNote, missing, errors, groupText, answered };
}

/* ---------- תוצאות ---------- */

export async function history() {
  await ensureSequential();
  const sql = await db();
  return sql`
    select id, number, session, type, date_heb, time, total, present, bishuv, chaser, lo_ana, nirsham,
      pct::float as pct, passed, imported, test, closed_at, closed_by
    from reviews where status = 'closed' order by number desc`;
}

export async function reviewDetail(reviewId: number) {
  const sql = await db();
  const [review] = await sql`select id, number, date_heb, time, type, pct::float as pct, passed, imported from reviews where id = ${reviewId}`;
  if (!review) throw new HttpError(404, 'לא נמצא');
  const entries = await sql`
    select student_id as id, last_name, first_name, status, note from entries
    where review_id = ${reviewId} and status <> 'נוכח' order by last_name, first_name`;
  return { review, entries };
}

export async function searchStudents(q: string) {
  const sql = await db();
  const term = `%${normText(q)}%`;
  return sql`
    select distinct on (e.student_id) e.student_id as id, e.last_name, e.first_name
    from entries e join reviews r on r.id = e.review_id
    where (e.last_name || ' ' || e.first_name) ilike ${term}
    order by e.student_id, r.created_at desc
    limit 30`;
}

/**
 * כל הביקורות של תלמיד, מהחדשה לישנה.
 * בגיליון הישן תא של נוכח נשאר ריק, ולכן בביקורות המיובאות אין שורה למי שנכח.
 * ביקורת מיובאת בלי שורה, שנמצאת בין הביקורת הראשונה לאחרונה שבהן התלמיד מופיע — נחשבת "נוכח"
 * (מחוץ לטווח הזה אי אפשר לדעת אם כבר/עוד למד בישיבה). בביקורות מהאפליקציה לכל תלמיד ברשימה יש שורה.
 */
/* בגיליון הישן כל מי שהיה פעם תלמיד נשאר שורה, ותא ריק = נוכח — גם לבוגרים / חיילים שכבר לא היו בישיבה.
   לכן לפי עמודת "סטטוס" בגיליון: מי שלא מסומן שם "תלמיד" / "חצי יום" — נחשב ברשימה רק עד הרישום האחרון שלו בביקורות המיובאות.
   הרשימה נקראת מהגיליון פעם אחת ונשמרת (import_left). */
let leftCache: Set<string> | null = null;
async function importLeft(): Promise<Set<string>> {
  if (leftCache) return leftCache;
  const sql = await db();
  try {
    const [done] = await sql`select 1 from app_settings where key = 'import_left_v1'`;
    if (!done) {
      const rows = await readSheet(config.historySheetId, config.historySheetName);
      const hi = rows.findIndex((r, i) => i < 40 && r.some((c) => normText(c).startsWith('תעודת זהות')));
      if (hi === -1) throw new Error('no header');
      const h = rows[hi].map(normText);
      const cId = h.findIndex((x) => x.startsWith('תעודת זהות')), cSt = h.indexOf('סטטוס');
      if (cSt === -1) throw new Error('no status column');
      const ids = [...new Set(rows.slice(hi + 1)
        .filter((r) => !/^(תלמיד|חצי יום)/.test(normText(r[cSt])))
        .map((r) => normId(r[cId])).filter(Boolean))];
      await sql.begin(async (tx) => {
        for (let i = 0; i < ids.length; i += 500) await tx`insert into import_left ${tx(ids.slice(i, i + 500).map((student_id) => ({ student_id })))} on conflict do nothing`;
        await tx`insert into app_settings (key, value, updated_by) values ('import_left_v1', ${String(ids.length)}, 'system') on conflict (key) do nothing`;
      });
    }
    leftCache = new Set((await sql`select student_id from import_left`).map((r) => r.student_id as string));
  } catch (e) {
    console.error('import_left', e);
    return new Set();   // בלי הגיליון — כמו קודם
  }
  return leftCache;
}

export async function studentHistory(studentId: string) {
  const sql = await db();
  const id = normId(studentId);
  const rows = await sql`
    select r.id, r.number, r.date_heb, r.time, r.type, r.imported, e.status, e.note, e.last_name, e.first_name
    from entries e join reviews r on r.id = e.review_id
    where e.student_id = ${id} and r.status = 'closed' and r.number is not null
    order by r.number desc`;
  if (!rows.length) return rows;
  const nums = rows.map((r) => r.number as number);
  // מי שעזב (בוגר / צבא): משלימים "נוכח" רק עד הרישום האחרון שלו בביקורות המיובאות
  const impNums = rows.filter((r) => r.imported).map((r) => r.number as number);
  const top = (await importLeft()).has(id) ? (impNums.length ? Math.max(...impNums) : -1) : Math.max(...nums);
  const gaps = await sql`
    select id, number, date_heb, time, type, imported from reviews r
    where status = 'closed' and imported and number between ${Math.min(...nums)} and ${top}
      and not exists (select 1 from entries e where e.review_id = r.id and e.student_id = ${id})`;
  const filled = gaps.map((g) => ({ ...g, number: g.number as number, status: 'נוכח', note: '', inferred: true, last_name: rows[0].last_name, first_name: rows[0].first_name }));
  return [...rows.map((r) => ({ ...r, number: r.number as number })), ...filled].sort((a, b) => b.number - a.number);
}

const REVIEW_COLS = 'id, number, date_heb, time, type, total, chaser, nirsham, bishuv, lo_ana, pct::float as pct, passed, test';

/** טבלת תלמידים × ביקורות: תלמידי הביקורת הפתוחה (או האחרונה שנסגרה), והסטטוס שלהם בכל ביקורת */
async function studentTable(reviews: readonly { id?: unknown }[]) {
  const sql = await db();
  const [open] = await sql`select id from reviews where status = 'open'`;
  const ids = reviews.map((r) => Number(r.id));
  const baseId = open ? open.id : ids[0];
  const people = await sql`select student_id, last_name, first_name from entries where review_id = ${baseId} order by last_name, first_name`;
  const marks = await sql`select review_id, student_id, status, note from entries where review_id = any(${ids}) and student_id = any(${people.map((p) => p.student_id)})`;
  const map = new Map<string, { s: string; n: string }>();
  marks.forEach((m) => map.set(`${m.review_id}:${m.student_id}`, { s: m.status === 'נוכח' ? '' : m.status, n: m.note || '' }));
  // ביקורות ישנות שיובאו מהגיליון: נשמרו רק מי שלא היו נוכחים (תא ריק בגיליון = נוכח).
  // לכן שם "אין רישום" = נוכח — מהביקורת הראשונה שבה התלמיד מופיע בכלל (לפניה כנראה עוד לא היה בישיבה)
  const imported = new Set((await sql`select id from reviews where id = any(${ids}) and coalesce(imported, false)`).map((r) => Number(r.id)));
  const num = new Map(reviews.map((r) => [Number(r.id), Number((r as { number?: unknown }).number)]));
  const first = new Map<string, number>();
  const lastImp = new Map<string, number>();
  const left = imported.size ? await importLeft() : new Set<string>();
  if (imported.size) {
    const rows = await sql`select e.student_id, min(r.number) as first, max(r.number) filter (where r.imported) as last_imp
      from entries e join reviews r on r.id = e.review_id
      where e.student_id = any(${people.map((p) => p.student_id)}) group by e.student_id`;
    rows.forEach((r) => { first.set(r.student_id as string, Number(r.first)); if (r.last_imp != null) lastImp.set(r.student_id as string, Number(r.last_imp)); });
  }
  const outOf = (rid: number, sid: string) => {
    if (map.has(`${rid}:${sid}`)) return false;
    if (!imported.has(rid)) return true;
    const f = first.get(sid);
    const n = num.get(rid) ?? 0;
    if (f === undefined || n < f) return true;
    // עזב (בוגר / צבא) — אחרי הרישום האחרון שלו בגיליון הישן כבר לא היה ברשימה
    return left.has(sid) && n > (lastImp.get(sid) ?? -1);
  };
  return people.map((p) => ({
    id: p.student_id as string, last: p.last_name as string, first: p.first_name as string,
    statuses: reviews.map((r) => map.get(`${r.id}:${p.student_id}`)?.s || ''),
    notes: reviews.map((r) => map.get(`${r.id}:${p.student_id}`)?.n || ''),
    // לא היה ברשימת התלמידים של הביקורת (עוד לא הגיע לישיבה / לא היה רשום) — לא "נוכח"
    out: reviews.map((r) => outOf(Number(r.id), p.student_id as string)),
  }));
}

/** נתוני הדפסה: N הביקורות האחרונות (או כל ביקורות הזמן), לתלמידי הביקורת הפתוחה (או האחרונה שנסגרה) */
export async function printData(kind: string, count: number | 'zman') {
  await ensureSequential();
  const sql = await db();
  const { reviews, zman } = count === 'zman' ? await zmanReviews() : {
    zman: '',
    reviews: await sql`
      select ${sql.unsafe(REVIEW_COLS)}
      from reviews where status = 'closed' order by number desc limit ${Math.min(Math.max(count || 3, 1), 10)}`,
  };
  if (!reviews.length) return { reviews: [], rows: [], zman };
  if (kind === 'cover') return { reviews, rows: [], zman };
  const rows = (await studentTable(reviews)).filter((row) => {
    const s = row.statuses[0];
    if (kind === 'missing') return s === 'חסר' || s === 'לא ענה';
    if (kind === 'bishuv') return s === 'בישוב';
    if (kind === 'nirsham') return s === 'נרשם';
    return true;
  });
  return { reviews, rows, zman };
}

/** כל הביקורות שנסגרו בזמן הנוכחי (בבין הזמנים — הזמן האחרון), מהחדשה לישנה */
async function zmanReviews() {
  const sql = await db();
  const z = currentZman();
  const all = await sql`select ${sql.unsafe(REVIEW_COLS)} from reviews where status = 'closed' order by number`;
  // שנה חסרה (ביקורות ישנות מהגיליון) — לוקחים מהביקורת שלפניה
  let lastYear: number | null = null;
  const inZman = all.filter((r) => {
    const d = parseHebDate(r.date_heb);
    if (!d) return false;
    if (d.year === null) d.year = lastYear; else lastYear = d.year;
    return sameZman(zmanOf(d), z);
  });
  return { reviews: inZman.reverse(), zman: z ? zmanLabel(z) : '' };
}

/** מסך ראש הישיבה: N הביקורות האחרונות, או כל הביקורות מתחילת הזמן הנוכחי (בבין הזמנים — הזמן האחרון) */
export async function roshData(sel: number | 'zman' | 'streak') {
  await ensureSequential();
  const sql = await db();
  let reviews;
  let zman = '';
  if (sel === 'streak') {
    // מעקב תלמידים: 30 הביקורות האחרונות, בלי ביקורות שנסגרו במצב בדיקה
    reviews = await sql`select ${sql.unsafe(REVIEW_COLS)} from reviews where status = 'closed' and not coalesce(test, false) order by number desc limit 30`;
  } else if (sel === 'zman') {
    ({ reviews, zman } = await zmanReviews());
  } else {
    reviews = await sql`select ${sql.unsafe(REVIEW_COLS)} from reviews where status = 'closed' order by number desc limit ${Math.min(Math.max(sel, 1), 10)}`;
  }
  if (!reviews.length) return { reviews: [], rows: [], zman };
  return { reviews, rows: await studentTable(reviews), zman };
}

/* ---------- קישור קבוע לראש הישיבה (צפייה בלבד, בלי סיסמה) ---------- */

const ROSH_KEY = 'rosh_token';

export async function roshToken(create: boolean, user: string) {
  let t = await getSetting(ROSH_KEY);
  if (!t && create) {
    t = randomBytes(18).toString('base64url');
    await setSetting(ROSH_KEY, t, user);
    await audit(user, 'rosh-link', { action: 'create' });
  }
  return t;
}

export async function rotateRoshToken(user: string) {
  const t = randomBytes(18).toString('base64url');
  await setSetting(ROSH_KEY, t, user);
  await audit(user, 'rosh-link', { action: 'rotate' });
  return t;
}

export async function checkRoshToken(t: string): Promise<boolean> {
  const real = await getSetting(ROSH_KEY);
  if (!real || !t || t.length !== real.length) return false;
  return timingSafeEqual(Buffer.from(t), Buffer.from(real));
}

/* ---------- ייבוא חד-פעמי מגיליון "מסד" בקובץ ביקורת הישן ---------- */

function num(v: string): number | null {
  const t = String(v || '').replace(/[^\d.\-]/g, '');
  const n = t === '' ? NaN : Number(t);
  return Number.isFinite(n) ? n : null;
}
function pctValue(v: string): number | null {
  const s = String(v || '').trim();
  if (!s) return null;
  const n = num(s);
  if (n === null) return null;
  // בעמודות ישנות האחוז נשמר כמספר שלם (91.4 במקום 0.914) — מנרמלים לשבר
  let p = s.includes('%') ? n / 100 : n;
  while (p > 1.5) p /= 100;
  return p;
}

export async function importHistory(user: string) {
  const rows = await readSheet(config.historySheetId, config.historySheetName);
  if (rows.length < 14) throw new HttpError(400, 'גיליון "מסד" נראה ריק');

  const headerIdx = rows.findIndex((r, i) => i < 40 && r.some((c) => normText(c).startsWith('תעודת זהות')));
  if (headerIdx === -1) throw new HttpError(400, 'לא נמצאה שורת הכותרות במסד');
  const header = rows[headerIdx].map(normText);
  const cId = header.findIndex((h) => h.startsWith('תעודת זהות'));
  const cLast = header.indexOf('שם משפחה');
  const cFirst = header.indexOf('שם פרטי');
  if (cLast === -1 || cFirst === -1) throw new HttpError(400, 'חסרות עמודות שם משפחה / שם פרטי');

  const width = Math.max(...rows.map((r) => r.length));
  const reviewCols: { col: number; number: number }[] = [];
  for (let c = 0; c < width; c++) {
    const v = normText(rows[0]?.[c]);
    if (/^\d+$/.test(v) && Number(v) > 0) reviewCols.push({ col: c, number: Number(v) });
  }
  if (!reviewCols.length) throw new HttpError(400, 'לא נמצאו עמודות ביקורת');

  const students = rows.slice(headerIdx + 1).map((r) => ({
    id: normId(r[cId]), last: normText(r[cLast]), first: normText(r[cFirst]), row: r,
  })).filter((s) => s.last || s.first);

  const sql = await db();
  const cell = (r: number, c: number) => normText(rows[r]?.[c]);
  let imported = 0, skipped = 0, entryCount = 0;

  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(872342)`;
    const existing = new Set((await tx`select number from reviews where number is not null`).map((r) => r.number));
    for (const { col, number } of reviewCols) {
      if (existing.has(number)) { skipped++; continue; }
      const total = num(cell(4, col)) ?? 0;
      const chaser = num(cell(5, col)) ?? 0;
      const nirsham = num(cell(6, col)) ?? 0;
      const bishuv = num(cell(8, col)) ?? 0;
      const loAna = num(cell(9, col)) ?? 0;
      const pct = pctValue(cell(10, col));
      const result = cell(11, col);
      // בביקורות 153–154 הסקריפט הישן כתב את השעה בשורת "סוג ביקורת"
      let time = cell(2, col);
      let type = cell(3, col);
      if (!time && /^\d{1,2}:\d{2}$/.test(type)) { time = type; type = 'פנימית'; }
      const [r] = await tx`
        insert into reviews (number, status, type, date_heb, time, total, present, bishuv, chaser, lo_ana, nirsham,
          pct, passed, imported, created_by, closed_at, closed_by)
        values (${number}, 'closed', ${type}, ${cell(1, col)}, ${time}, ${total},
          ${Math.max(total - chaser - nirsham - bishuv - loAna, 0)}, ${bishuv}, ${chaser}, ${loAna}, ${nirsham},
          ${pct}, ${result ? result === 'עובר' : pct !== null ? pct >= config.passThreshold : null}, true, ${user}, now(), ${user})
        returning id`;
      const seen = new Set<string>();
      const entries = students
        .map((s) => ({ s, status: normText(s.row[col]) }))
        .filter(({ s, status }) => status && s.id && !seen.has(s.id) && seen.add(s.id))
        .map(({ s, status }) => ({
          review_id: r.id, student_id: s.id, last_name: s.last, first_name: s.first, status, updated_by: user,
        }));
      for (let i = 0; i < entries.length; i += 500) await tx`insert into entries ${tx(entries.slice(i, i + 500))}`;
      entryCount += entries.length;
      imported++;
    }
  });
  await audit(user, 'import', { imported, skipped, entryCount });
  return { imported, skipped, entries: entryCount };
}
