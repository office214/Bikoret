import { randomBytes } from 'crypto';
import { db, audit } from './db';
import { getSetting, setSetting } from './secure';
import { aiFreeIn, aiReply, geminiKey, type AiReply } from './ai';

/*
 * קליטת תשובות SMS של תלמידים.
 * אפליקציית העברה בטלפון של המזכירות (אנדרואיד) שולחת כל SMS נכנס לכתובת סודית במערכת.
 * המערכת מזהה את התלמיד לפי מספר הטלפון (מתוך הביקורת הפתוחה) ואת התשובה לפי הטקסט:
 *   1 / "בישוב"                       → בישוב
 *   2 / "מחוץ לישוב" / "לא בישוב" / "בחוץ" → חסר
 * מי שמסומן חסר וכתב סיבה — הסיבה נשמרת כהערה על "חסר".
 * מסמנים רק תלמיד שעדיין "לא ענה" (מי שכבר סומן נוכח — לא נוגעים), או שסומן קודם אוטומטית מ-SMS (תיקון).
 * תשובה שלא זוהתה — נשארת ברשימה לאישור בלחיצה אחת.
 */

export const AUTO_BY = 'תשובת SMS';
const KEY = 'sms_inbound_key';

export async function inboundKey(create: boolean, by: string): Promise<string> {
  let k = await getSetting(KEY);
  if (!k && create) { k = randomBytes(18).toString('base64url'); await setSetting(KEY, k, by); }
  return k;
}
export async function rotateInboundKey(by: string) {
  const k = randomBytes(18).toString('base64url');
  await setSetting(KEY, k, by);
  return k;
}

/** 9 הספרות האחרונות — 0501234567 / +972501234567 / 972-50-123-4567 משתווים */
const tail9 = (p: string) => String(p || '').replace(/\D/g, '').slice(-9);

/** מה התלמיד ענה: 'בישוב' / 'חסר' / null (לא ברור) */
export function parseReply(raw: string): 'בישוב' | 'חסר' | null {
  const t = String(raw || '')
    .replace(/[֑-ׇ]/g, '')               // ניקוד
    .replace(/[״"'׳`.,!?;:()\-–—_*]/g, ' ')
    .replace(/יישוב/g, 'ישוב')
    .toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/^[1١]$/.test(t)) return 'בישוב';
  if (/^[2٢]$/.test(t)) return 'חסר';
  const out = /(לא (אוכל|יכול|יוכל|אצליח|מצליח|אספיק|מספיק) להגיע|ב ?(ירושלים|בני ברק|טבריה|צפת|חיפה|תל אביב|בית שמש|מודיעין|פתח תקו?וה|אשדוד|נתניה|רמת גן|ביתר|אלעד|חברון|באר שבע|רחובות|ראשון|הרצליה|כפר סבא|רעננה|עפולה|אילת|קרית|מעלה אדומים|חו ל)|ב ?(ברית|חתונה|בר מצו?וה|הלו?ויה|שבע ברכות|בית חולים|קופת חולים|מילואים|צבא|טסט)|אצל ה?הורים|נסעתי|הביתה|באוטובוס|ברכבת|לא אגיע|לא מגיע|לא אבוא|לא בא|מחוץ ל?ה?ישוב|מחוץ|בחוץ|לא ב?ה?ישוב|לא בה?ישיבה|אינני ב?ישוב|אני לא בישוב|off campus|off|outside|not on campus|out of (the )?(campus|yishuv|town))/.test(t);
  const inn = /(ב?ה?ישוב|בה?ישיבה|on campus|in (the )?(campus|yishuv|town))/.test(t);
  // קרוב ובדרך ("עוד רגע מגיע", "תכף בביהמ\"ד", "הגעתי") — בישוב. בכוונה בלי "בדרך לישיבה": זה יכול להיות גם מעיר אחרת.
  const near = /((עוד )?רגע|תכף|כבר|מיד|עכשיו) ?(מגיע|אגיע|בא|שם|נכנס|ב ?ביהמ|ב ?בית ה?מדרש)|הגעתי|בדרך ל ?(ביהמ|בית ה?מדרש)|ליד ה?(ישיבה|ביהמ|בית ה?מדרש)/.test(t);
  if (out) return 'חסר';
  if (inn || near) return 'בישוב';
  // רק ספרה אחת בתחילת ההודעה ("1 תודה", "2.")
  const m = t.match(/^([12])(\s|$)/);
  if (m) return m[1] === '1' ? 'בישוב' : 'חסר';
  return null;
}

/**
 * הסיבה שהתלמיד כתב (למי שמסומן חסר) — נשמרת כהערה על "חסר", כמו בלחיצה ארוכה על "חסר".
 * "2" או "מחוץ לישוב" לבד — בלי הערה. "2 - בחתונה של אחי" → "בחתונה של אחי".
 */
export function reasonOf(raw: string): string {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[2٢](?=\s|$|[-–—.,:)])\s*[-–—.,:)]*\s*/, '').trim();
  const bare = t.replace(/[\u0591-\u05C7]/g, '').replace(/[״"'׳`.,!?;:()\-–—_*]/g, ' ').replace(/יישוב/g, 'ישוב').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!bare || /^(אני )?(נמצא |הייתי |הייתה )?(מחוץ ל?ה?ישוב|מחוץ|בחוץ|לא ב?ה?ישוב|לא נמצא ב?ישוב|off campus|off|outside|not on campus)( תודה)?$/.test(bare)) return '';
  if (!/[\p{L}]/u.test(t)) return '';
  // בלי Gemini — תמצית: עד ~40 תווים, חיתוך בסוף מילה (ההערה מגיעה לראש הישיבה)
  const n = thirdPerson(t);
  if (n.length <= 40) return n;
  const cut = n.slice(0, 40);
  return cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : 40).replace(/[\s,.\-–—]+$/, '') + '…';
}

/* ---------- ההערה מגיעה לראש הישיבה — מגוף ראשון ("אני בחתונה של אחי") לגוף שלישי ("בחתונה של אחיו") ---------- */

const FINAL: Record<string, string> = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };
const finalize = (w: string) => (w.length > 1 && FINAL[w.slice(-1)] ? w.slice(0, -1) + FINAL[w.slice(-1)] : w);

/** מילים שלמות (אחרי ה/ו/ב/ל/מ/ש/כ בתחילתן) */
const WORDS: Record<string, string> = {
  שלי: 'שלו', לי: 'לו', אותי: 'אותו', אצלי: 'אצלו', עלי: 'עליו', עליי: 'עליו', ממני: 'ממנו', בשבילי: 'בשבילו', עצמי: 'עצמו', איתי: 'איתו', אתי: 'איתו',
  אחי: 'אחיו', אחיי: 'אחיו', אחותי: 'אחותו', אשתי: 'אשתו', אבי: 'אביו', אמי: 'אמו', סבי: 'סבו', סבתי: 'סבתו', דודי: 'דודו', דודתי: 'דודתו',
  גיסי: 'גיסו', גיסתי: 'גיסתו', בתי: 'בתו', ביתי: 'ביתו', דירתי: 'דירתו', הוריי: 'הוריו', הורי: 'הוריו', חתונתי: 'חתונתו', כלתי: 'כלתו', חמי: 'חמיו',
  הייתי: 'היה', אהיה: 'יהיה', אגיע: 'יגיע', אחזור: 'יחזור', אצא: 'יצא', אלך: 'ילך', אסע: 'יסע', אוכל: 'יוכל', אשאר: 'יישאר', אנסה: 'ינסה', אבוא: 'יבוא',
  הגעתי: 'הגיע', הבאתי: 'הביא', הכרתי: 'הכיר', הסעתי: 'הסיע', הטסתי: 'הטיס', נתתי: 'נתן', לקחתי: 'לקח',
  יכולתי: 'יכול', רציתי: 'רצה', ראיתי: 'ראה', קיבלתי: 'קיבל', ביקשתי: 'ביקש', דיברתי: 'דיבר', סיפרתי: 'סיפר', שכחתי: 'שכח', שמתי: 'שם', באתי: 'בא', קמתי: 'קם',
};
/** נשארות כמו שהן: תארים שנגמרים ב-תי ("אירוע משפחתי") */
const KEEP = new Set(['משפחתי', 'אמיתי', 'בעייתי', 'ספרותי', 'זמני', 'שבתי', 'חגיגתי', 'צבאי', 'דחוף']);
const PREFIX = /^(ו?(?:ש|כש|מ|ב|ל|כ|ה)?)(.*)$/;

function convertWord(w: string): string {
  if (KEEP.has(w)) return w;
  if (WORDS[w]) return WORDS[w];
  const m = w.match(PREFIX);
  if (m && m[1] && WORDS[m[2]]) return m[1] + WORDS[m[2]];
  // פועל בעבר, גוף ראשון: ...תי
  if (w.length >= 4 && w.endsWith('תי')) {
    const base = w.slice(0, -2);
    if (base.endsWith('י')) return base.slice(0, -1) + 'ה';                         // חליתי → חלה, קניתי → קנה
    if (base.length === 4 && base[0] === 'ה' && base[1] !== 'ת') return base.slice(0, 3) + 'י' + finalize(base[3]);   // הגעתי → הגיע, הרגשתי → הרגיש
    if (base.length === 4 && base.startsWith('הת')) return base.slice(0, 3) + 'י' + finalize(base[3]);                // התחלתי → התחיל
    if (base.length >= 2) return finalize(base);                                    // נסעתי → נסע, הלכתי → הלך, התחתנתי → התחתן
  }
  return w;
}

export function thirdPerson(text: string): string {
  let t = text.trim()
    .replace(/^(כי|בגלל ש|מכיוון ש)?\s*אני\s+/, (_m, c) => (c ? `${c} ` : ''))        // "אני בחתונה" → "בחתונה"
    .replace(/(^|[\s,.:;\-–—(])אני(?=[\s,.:;!?)]|$)/g, '$1הוא');                     // באמצע משפט: "כי אני חולה" → "כי הוא חולה"
  t = t.replace(/[\u05D0-\u05EA]+/g, convertWord);
  return t.replace(/^כי\s+/, '');
}

/** קולטים תשובות רק בתוך חלון: 24 שעות מה-SMS האחרון שנשלח לביקורת הפתוחה (התחלה / לא ענו) */
export const WINDOW_HOURS = 24;
const PING_KEY = 'sms_inbound_last';

/** מתי הגיעה הודעה אחרונה מהטלפון (בלי תוכן ובלי מספר) — כדי לראות בהגדרות שהחיבור עובד */
export async function lastPing(): Promise<string | null> {
  return (await getSetting(PING_KEY)) || null;
}

/** הביקורת הפתוחה, אם נשלח לה SMS ב-24 השעות האחרונות; עד מתי החלון פתוח */
/**
 * חלון הקליטה: ביקורת *פנימית* פתוחה, ובתוך 24 שעות מה-SMS האחרון שנשלח בה.
 * כל מערכת תשובות ה-SMS (קליטה, Gemini, כרטיסיות לאישור, סימון אוטומטי) שייכת לביקורת פנימית בלבד — לא לביקורת אמת.
 */
export async function openWindow(): Promise<{ id: number; until: string } | null> {
  const sql = await db();
  const [w] = await sql`
    select r.id, max(l.created_at) + make_interval(hours => ${WINDOW_HOURS}) as until
    from reviews r join sms_log l on l.review_id = r.id
    where r.status = 'open' and not starts_with(r.type, 'חיצונית')   -- מערכת התשובות היא לביקורת פנימית בלבד (בביקורת אמת אין קליטה בכלל)
      and l.ok and l.kind in ('start', 'noanswer', 'start-test', 'noanswer-test')
    group by r.id
    having max(l.created_at) > now() - make_interval(hours => ${WINDOW_HOURS})`;
  return w ? { id: Number(w.id), until: new Date(w.until).toISOString() } : null;
}

type Result = 'applied' | 'kept' | 'unclear' | 'unknown' | 'no_review' | 'multi' | 'outside';

/** הודעה נכנסת אחת: נשמרת, ואם אפשר — מסמנת את התלמיד */
/** שם כפי שמופיע בהתראה של וואטסאפ ("כהן משה", "משה כהן 🙂") → מילים בלבד */
const words = (s: string) => String(s || '').replace(/[^\u05D0-\u05EAa-zA-Z0-9\s'"-]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length > 1);

/**
 * הודעה נכנסת אחת (SMS, או וואטסאפ מתוך ההתראות בטלפון): נשמרת, ואם אפשר — מסמנת את התלמיד.
 * בוואטסאפ, כשהשולח שמור באנשי הקשר, מגיע לפעמים רק השם — אז מזהים לפי שם התלמיד בביקורת הפתוחה.
 */
export async function handleInbound(fromRaw: string, text: string, opts: { channel?: string; name?: string } = {}): Promise<{ result: Result; student?: string; status?: string; queued?: boolean }> {
  const channel = opts.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const byName = String(opts.name || '').trim().slice(0, 60);
  const sql = await db();
  const from = String(fromRaw || '').trim().slice(0, 40) || (byName ? `שם: ${byName}` : '');
  const body = String(text || '').trim().slice(0, 1000);
  let parsed = parseReply(body);
  let note = parsed === 'חסר' ? reasonOf(body) : '';
  let via = 'rules';
  // רגע ההגעה: הודעה חדשה תמיד גוברת על ישנה — גם אם הישנה סיימה (Gemini) אחריה
  const [{ t0 }] = await sql`select clock_timestamp() as t0`;
  await setSetting(PING_KEY, new Date().toISOString(), 'sms').catch(() => {});
  // מחוץ לחלון (אין ביקורת פתוחה, או שעברו 24 שעות מה-SMS האחרון) — ההודעה לא נשמרת בכלל
  const win = await openWindow();
  if (!win) return { result: 'outside' };
  const review = { id: win.id };
  // האפליקציה בטלפון מעבירה כל SMS שמגיע למזכירות (גם קודי אימות, הודעות מהבנק וכו').
  // מהודעה שלא מתלמיד בביקורת הפתוחה שומרים את הטקסט רק אם הוא נראה כמו תשובה לביקורת.
  const keepText = (result: Result) => (result === 'unknown' ? (parsed ? body : '') : body);
  const save = (result: Result, extra: { student_id?: string; student?: string; prev?: string; aiWait?: boolean } = {}) => sql`
    insert into sms_inbox (at, phone, text, review_id, student_id, student, parsed, result, prev_status, via, note, channel, ai_wait)
    values (${t0}, ${from}, ${keepText(result)}, ${review.id}, ${extra.student_id ?? null}, ${extra.student ?? null}, ${parsed}, ${result}, ${extra.prev ?? null}, ${via}, ${note || null}, ${channel}, ${!!extra.aiWait})`;
  const t9 = tail9(fromRaw);
  type M = { student_id: string; first_name: string; last_name: string; status: string; updated_by: string | null };
  let matches: M[] = t9.length === 9 ? await sql<M[]>`
    select student_id, first_name, last_name, status, updated_by from entries
    where review_id = ${review.id} and right(regexp_replace(phone, '\\D', '', 'g'), 9) = ${t9}` : [];
  // בלי מספר (איש קשר שמור בשם): התלמיד שגם שם המשפחה וגם השם הפרטי שלו מופיעים בשם שבהתראה
  if (!matches.length && t9.length !== 9 && byName) {
    const w = new Set(words(byName));
    const all = await sql<M[]>`select student_id, first_name, last_name, status, updated_by from entries where review_id = ${review.id}`;
    matches = all.filter((e) => words(e.last_name).every((x) => w.has(x)) && words(e.first_name).some((x) => w.has(x)));
  }
  if (!matches.length) { await save('unknown'); return { result: 'unknown' }; }
  if (matches.length > 1) {
    await save('multi', { student: matches.map((m) => `${m.last_name} ${m.first_name}`).join(' / ') });
    return { result: 'multi' };
  }
  const e = matches[0];
  const name = `${e.last_name} ${e.first_name}`;
  // ניסוח חופשי (לא רק 1 / 2): Gemini מבין את התשובה ומנסח את הסיבה בגוף שלישי — רק כשהתלמיד בכלל ניתן לשינוי
  // תלמיד יכול לתקן את עצמו ב-SMS נוסף ("קפיצת הדרך") — כל עוד הסטטוס שלו בא מ-SMS (גם תשובה לא ברורה שהמזכירות אישרה).
  // מה שהמזכירות סימנה בעצמה (נוכח / חסר בלחיצה וכו') — לא משתנה מ-SMS.
  const fromSms = (e.updated_by || '').startsWith(AUTO_BY);
  const changeable = e.status === 'לא ענה' || (fromSms && (e.status === 'בישוב' || e.status === 'חסר'));
  // תשובה קצרה וחד-משמעית ("1", "2", "בישוב", "מחוץ לישוב") — לפי הכללים, בלי לחכות ל-Gemini.
  // כל השאר — Gemini מכריע (הכללים מחפשים מילים, ו"באוטובוס בדרך לישוב, עוד שעה" נראה להם "בישוב");
  // הכללים נשארים רק לגיבוי, אם Gemini לא ענה בזמן.
  const simple = /^\s*[12١٢]\s*[.!]?\s*$/.test(body) || (!!parsed && !note && body.replace(/\s+/g, ' ').trim().split(' ').length <= 3);
  let aiFailed = false;
  if (!simple) {   // גם כשאי אפשר לשנות (סומן ידנית) — כדי שבכרטיסייה יהיה כתוב מה התלמיד אמר
    const ai = await aiReply(body).catch(() => null);
    if (ai) { parsed = ai.status; note = ai.status === 'חסר' ? ai.note : ''; via = 'ai'; }
    else aiFailed = !!(await geminiKey().catch(() => ''));   // בלי מפתח אין מה לחכות לו
  }
  if (!parsed) {
    // Gemini עמוס / חרג מהמכסה (למשל 20 תשובות בבת אחת) — נכנס לתור, ונבדק כש-Google מאפשר (drainAi)
    await save('unclear', { student_id: e.student_id, student: name, prev: e.status, aiWait: aiFailed });
    return { result: 'unclear', student: name, queued: aiFailed };
  }
  // מסמנים רק מי שעוד "לא ענה", או מי שסומן קודם מ-SMS (התלמיד תיקן את עצמו) — ורק אם לא הגיעה בינתיים הודעה חדשה יותר שכבר סימנה
  const [u] = changeable ? await sql`
    update entries set status = ${parsed}, note = ${parsed === 'חסר' ? note : ''}, updated_at = clock_timestamp(), updated_by = ${AUTO_BY}
    where review_id = ${review.id} and student_id = ${e.student_id}
      and (status = 'לא ענה' or (starts_with(coalesce(updated_by, ''), ${AUTO_BY}) and status in ('בישוב', 'חסר')))
      and not (starts_with(coalesce(updated_by, ''), ${AUTO_BY}) and updated_at > ${t0})
    returning status` : [];
  if (!u) {
    const [cur] = await sql`select status, updated_by, updated_at > ${t0} as newer from entries where review_id = ${review.id} and student_id = ${e.student_id}`;
    const newerSms = !!cur?.newer && String(cur.updated_by || '').startsWith(AUTO_BY);
    // סתירה לסימון ידני של המזכירות (למשל סומן "חסר" והוא כותב "ביישוב") — לא משנים לבד, אבל מעלים כרטיסייה לאישור עם מה שזוהה
    if (!newerSms && cur && cur.status !== parsed) {
      await save('unclear', { student_id: e.student_id, student: name, prev: cur.status });
      return { result: 'unclear', student: name, status: parsed };
    }
    await save('kept', { student_id: e.student_id, student: name, prev: cur?.status ?? e.status });
    return { result: 'kept', student: name, status: parsed };
  }
  await save('applied', { student_id: e.student_id, student: name, prev: e.status });
  await audit(AUTO_BY, 'sms-reply-mark', { reviewId: review.id, student: e.student_id, status: parsed });
  // הודעה קודמת של אותו תלמיד שחיכתה לאישור — כבר לא רלוונטית (ההודעה החדשה קובעת)
  await sql`update sms_inbox set handled = true where review_id = ${review.id} and student_id = ${e.student_id} and result in ('unclear', 'multi') and not handled and at < ${t0}`;
  return { result: 'applied', student: name, status: parsed };
}

/**
 * התור ל-Gemini: תשובות שנשמרו "לא ברורות" רק כי Gemini היה עמוס / במכסה.
 * עובר אחת-אחת, מהישנה לחדשה, ופונה ל-Gemini רק כשמד הקצב אומר שיש מקום (או כש-Google אמר שאפשר שוב).
 * רק "מנקה" אחד בכל פעם (נעילה קצרה ב-ai_block), כדי ששני תהליכים לא יתחרו על אותה מכסה.
 * אם Gemini מבין — מסמנים את התלמיד באותם תנאים כמו תמיד; אם המזכירות כבר טיפלה בכרטיסייה — לא נוגעים.
 */
export async function drainAi(budgetMs = 50_000) {
  if (!(await geminiKey().catch(() => ''))) return;
  const sql = await db();
  const end = Date.now() + budgetMs;
  const lock = (secs = 20) => sql`insert into ai_block (model, until) values ('_drain', now() + make_interval(secs => ${secs}))
    on conflict (model) do update set until = excluded.until where ai_block.until < now() or ${owner} returning 1`;
  let owner = false;
  if (!(await lock()).length) return;          // מנקה אחר כבר עובד
  owner = true;
  try {
    while (Date.now() < end - 4000) {
      const [has] = await sql`select 1 from sms_inbox where ai_wait and not handled and result = 'unclear' limit 1`;
      if (!has) return;
      const wait = await aiFreeIn();
      if (wait > 0) {
        if (Date.now() + wait > end - 4000) return;   // הבא יתחיל את זה (הטלפון / מסך הביקורת)
        await lock(Math.ceil(wait / 1000) + 20);
        await new Promise((r) => setTimeout(r, wait));
      }
      await lock();
      const [m] = await sql`
        update sms_inbox set ai_lease = now(), ai_tries = ai_tries + 1
        where id = (select id from sms_inbox where ai_wait and not handled and result = 'unclear'
                    and (ai_lease is null or ai_lease < now() - interval '40 seconds') order by at limit 1 for update skip locked)
        returning id, at, review_id, student_id, text, ai_tries`;
      if (!m) return;
      const ai = await aiReply(String(m.text || '')).catch(() => null);
      if (!ai) {                                         // עדיין עמוס — חוזר לתור (עד 8 ניסיונות; אחר כך נשאר למזכירות)
        await sql`update sms_inbox set ai_lease = null, ai_wait = ${Number(m.ai_tries) < 8} where id = ${m.id}`;
        continue;
      }
      await sql`update sms_inbox set ai_wait = false, ai_lease = null where id = ${m.id}`;
      if (ai.status) await applyAi(m as unknown as { id: number; at: Date; review_id: number; student_id: string | null }, ai);
    }
  } finally {
    await sql`delete from ai_block where model = '_drain'`.catch(() => {});
  }
}

/** Gemini הבין תשובה מהתור — מסמנים (רק אם עדיין "לא ענה" או סומן קודם מ-SMS, ורק בביקורת פתוחה) */
async function applyAi(m: { id: number; at: Date; review_id: number; student_id: string | null }, ai: AiReply) {
  if (!m.student_id || !ai.status) return;
  const sql = await db();
  const note = ai.status === 'חסר' ? ai.note : '';
  const [u] = await sql`
    update entries e set status = ${ai.status}, note = ${note}, updated_at = clock_timestamp(), updated_by = ${AUTO_BY}
    from reviews r
    where e.review_id = ${m.review_id} and e.student_id = ${m.student_id} and r.id = e.review_id and r.status = 'open'
      and (e.status = 'לא ענה' or (starts_with(coalesce(e.updated_by, ''), ${AUTO_BY}) and e.status in ('בישוב', 'חסר')))
      and not (starts_with(coalesce(e.updated_by, ''), ${AUTO_BY}) and e.updated_at > ${m.at})   -- הגיעה בינתיים הודעה חדשה יותר
      and exists (select 1 from sms_inbox where id = ${m.id} and not handled)
    returning e.status`;
  if (!u) {
    // לא סומן: או שהודעה חדשה יותר כבר קבעה (kept), או סתירה לסימון ידני — נשארת כרטיסייה לאישור, עם מה שזוהה
    const [cur] = await sql`select status, updated_by, updated_at > ${m.at} as newer from entries where review_id = ${m.review_id} and student_id = ${m.student_id}`;
    const newerSms = !!cur?.newer && String(cur.updated_by || '').startsWith(AUTO_BY);
    const conflict = !newerSms && cur && cur.status !== ai.status;
    await sql`update sms_inbox set result = ${conflict ? 'unclear' : 'kept'}, parsed = ${ai.status}, via = 'ai', note = ${note || null},
      prev_status = ${cur?.status ?? null} where id = ${m.id} and not handled and result = 'unclear'`;
    return;
  }
  await sql`update sms_inbox set result = 'applied', parsed = ${ai.status}, via = 'ai', note = ${note || null}
    where id = ${m.id} and not handled and result = 'unclear'`;
  if (u) {
    await audit(AUTO_BY, 'sms-reply-mark', { reviewId: m.review_id, student: m.student_id, status: ai.status, queued: true });
    await sql`update sms_inbox set handled = true where review_id = ${m.review_id} and student_id = ${m.student_id} and id <> ${m.id} and result in ('unclear', 'multi') and not handled and at < ${m.at}`;
  }
}

/** יש תשובות שמחכות ל-Gemini? (מסך הביקורת מפעיל את התור כשיש) */
export async function aiQueued(reviewId: number) {
  const sql = await db();
  const [r] = await sql`select 1 from sms_inbox where review_id = ${reviewId} and ai_wait and not handled and result = 'unclear' limit 1`;
  return !!r;
}

/** התשובות של הביקורת הפתוחה — לפס במסך הביקורת */
export async function reviewReplies(reviewId: number) {
  const sql = await db();
  return sql`
    select id, at, phone, text, student_id, student, parsed, result, prev_status, handled, via, note, channel, ai_wait from sms_inbox
    where review_id = ${reviewId} order by at desc limit 100`;
}

/** תשובה לא ברורה: המזכירות בוחרת מה לסמן (או מתעלמת) */
export async function resolveReply(id: number, status: string | null, user: string) {
  const sql = await db();
  const [m] = await sql`select review_id, student_id, text from sms_inbox where id = ${id}`;
  if (!m) throw new Error('ההודעה לא נמצאה');
  if (status && m.student_id) {
    const rows = await sql`
      update entries e set status = ${status}, note = ${status === 'חסר' ? reasonOf(m.text) : ''}, updated_at = clock_timestamp(),
        updated_by = ${status === 'בישוב' || status === 'חסר' ? `${AUTO_BY} (${user})` : user}
      from reviews r where e.review_id = ${m.review_id} and e.student_id = ${m.student_id} and r.id = e.review_id and r.status = 'open'
      returning e.student_id`;
    if (!rows.length) throw new Error('הביקורת כבר נסגרה');
  }
  await sql`update sms_inbox set handled = true where id = ${id}`;
  return status === 'חסר' && m.student_id ? { reviewId: Number(m.review_id), studentId: String(m.student_id), text: String(m.text || '') } : null;
}

/**
 * אחרי אישור "חסר" בכרטיסייה: הסימון נשמר מיד עם תמצית פשוטה, ו-Gemini מנסח את ההערה ברקע
 * (כדי שהלחיצה לא תחכה לו). מחליפים רק אם ההערה לא שונתה בינתיים.
 */
export async function refineNote(x: { reviewId: number; studentId: string; text: string }) {
  const ai = await aiReply(x.text).catch(() => null);
  if (!ai?.note) return;
  const sql = await db();
  await sql`update entries set note = ${ai.note}
    where review_id = ${x.reviewId} and student_id = ${x.studentId} and status = 'חסר' and note = ${reasonOf(x.text)}`;
}

/** לבדיקה בהגדרות: מתי הגיעה ההודעה האחרונה, והאחרונות */
export async function inboxStatus() {
  const sql = await db();
  const rows = await sql`select at, phone, text, student, parsed, result, via, note, channel from sms_inbox order by at desc limit 8`;
  return rows;
}
