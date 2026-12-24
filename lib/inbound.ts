import { randomBytes } from 'crypto';
import { db, audit } from './db';
import { getSetting, setSetting } from './secure';
import { aiBatch, geminiKey, type AiReply } from './ai';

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

/** מה התלמיד ענה: 'נוכח' (בבית המדרש) / 'בישוב' / 'חסר' / null (לא ברור) */
export function parseReply(raw: string): 'נוכח' | 'בישוב' | 'חסר' | null {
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
  // בתוך בית המדרש ("אני בבית המדרש", "הייתי בביהמ"ד") — נוכח. אבל "לא בבית המדרש" — לא; ו"עוד רגע בביהמ"ד" — near (בישוב).
  const midrash = /(^|[^א-ת])ב ?(ביהמ|בית ה?מדרש|ביתמ|בית מ( |$))/.test(t) && !/לא ב ?(ביהמ|בית ה?מדרש|ביתמ)/.test(t);
  if (out) return 'חסר';
  if (near) return 'בישוב';
  if (midrash) return 'נוכח';
  if (inn) return 'בישוב';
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

/** טלפון הקליטה דיווח "אני כאן" (כל 5 דקות מגרסה 1.4, וגם לפני כל העברה) — לאזהרה במסך הביקורת אם הוא שותק */
const SEEN_KEY = 'sms_bridge_seen';
export async function noteBridge() { await setSetting(SEEN_KEY, new Date().toISOString(), 'sms').catch(() => {}); }
export async function bridgeSeen(): Promise<string | null> { return (await getSetting(SEEN_KEY).catch(() => '')) || null; }

/** מתי הגיעה הודעה אחרונה מהטלפון (בלי תוכן ובלי מספר) — כדי לראות בהגדרות שהחיבור עובד */
export async function lastPing(): Promise<string | null> {
  return (await getSetting(PING_KEY)) || null;
}

/**
 * חלון הקליטה: ביקורת *פנימית* פתוחה — 24 שעות מפתיחת הביקורת או מה-SMS האחרון שנשלח בה (המאוחר מביניהם).
 * לא תלוי בשליחת SMS: גם כשההודעה יצאה רק לקבוצת הוואטסאפ, תשובות התלמידים נקלטות.
 * כל מערכת תשובות ה-SMS (קליטה, Gemini, כרטיסיות לאישור, סימון אוטומטי) שייכת לביקורת פנימית בלבד — לא לביקורת אמת.
 */
export async function openWindow(): Promise<{ id: number; until: string; created: string } | null> {
  const sql = await db();
  const [w] = await sql`
    select r.id, r.created_at, greatest(r.created_at, max(l.created_at)) + make_interval(hours => ${WINDOW_HOURS}) as until
    from reviews r
    left join sms_log l on l.review_id = r.id and l.ok and l.kind in ('start', 'noanswer', 'start-test', 'noanswer-test')
    where r.status = 'open' and not starts_with(r.type, 'חיצונית')   -- מערכת התשובות היא לביקורת פנימית בלבד (בביקורת אמת אין קליטה בכלל)
    group by r.id, r.created_at
    having greatest(r.created_at, max(l.created_at)) > now() - make_interval(hours => ${WINDOW_HOURS})
    order by r.created_at desc limit 1`;
  return w ? { id: Number(w.id), until: new Date(w.until).toISOString(), created: new Date(w.created_at).toISOString() } : null;
}

/**
 * יש לתלמיד הודעה *מאוחרת יותר* (לפי שעת ההודעה, לא לפי שעת העיבוד) שכבר קבעה — סומנה אוטומטית או טופלה בכרטיסייה?
 * כך הסדר נשמר גם בקריאה רטרואקטיבית, וגם כשהודעה ישנה מסיימת עיבוד אחרי חדשה.
 */
const newerSql = (sql: Awaited<ReturnType<typeof db>>, reviewId: number, studentId: string, t0: Date) => sql`exists (
  select 1 from sms_inbox x where x.review_id = ${reviewId} and x.student_id = ${studentId} and x.at > ${t0}
    and (x.result = 'applied' or (x.handled and x.result in ('unclear', 'multi'))))`;

type Result = 'applied' | 'kept' | 'unclear' | 'unknown' | 'no_review' | 'multi' | 'outside' | 'duplicate';

/** הודעה נכנסת אחת: נשמרת, ואם אפשר — מסמנת את התלמיד */
/** שם כפי שמופיע בהתראה של וואטסאפ ("כהן משה", "משה כהן 🙂") → מילים בלבד */
/** מקף וגרש הם מפרידים: "יובל-שי" = "יובל שי" */
const words = (s: string) => String(s || '').replace(/[^\u05D0-\u05EAa-zA-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter((w) => w.length > 1);

/**
 * הודעה נכנסת אחת (SMS, או וואטסאפ מתוך ההתראות בטלפון): נשמרת, ואם אפשר — מסמנת את התלמיד.
 * בוואטסאפ, כשהשולח שמור באנשי הקשר, מגיע לפעמים רק השם — אז מזהים לפי שם התלמיד בביקורת הפתוחה.
 */
export async function handleInbound(fromRaw: string, text: string, opts: { channel?: string; name?: string; at?: number } = {}): Promise<{ result: Result; student?: string; status?: string; queued?: boolean }> {
  const channel = opts.channel === 'whatsapp' ? 'whatsapp' : 'sms';
  const byName = String(opts.name || '').trim().slice(0, 60);
  const sql = await db();
  const from = String(fromRaw || '').trim().slice(0, 40) || (byName ? `שם: ${byName}` : '');
  const body = String(text || '').trim().slice(0, 1000);
  let parsed = parseReply(body);
  let note = parsed === 'חסר' ? reasonOf(body) : '';
  let via = 'rules';
  // רגע ההגעה: הודעה חדשה תמיד גוברת על ישנה — גם אם הישנה סיימה (Gemini) אחריה
  let [{ t0 }] = await sql`select clock_timestamp() as t0`;
  await setSetting(PING_KEY, new Date().toISOString(), 'sms').catch(() => {});
  // מחוץ לחלון (אין ביקורת פתוחה, או שעברו 24 שעות מה-SMS האחרון) — ההודעה לא נשמרת בכלל
  const win = await openWindow();
  if (!win) return { result: 'outside' };
  const review = { id: win.id };
  // קריאה רטרואקטיבית מהטלפון: ההודעה מגיעה עם השעה המקורית שלה. הודעה מלפני פתיחת הביקורת — לא שייכת לה;
  // הודעה שכבר נקלטה (אותו מספר, אותו טקסט, אותן דקות) — לא נקלטת שוב.
  if (opts.at && Number.isFinite(opts.at)) {
    const at = new Date(Math.min(opts.at, Date.now()));
    if (at.getTime() < new Date(win.created).getTime()) return { result: 'outside' };
    const t9a = tail9(fromRaw);
    const [dup] = await sql`select 1 from sms_inbox where review_id = ${review.id} and text = ${body}
      and abs(extract(epoch from (at - ${at}))) < 180
      and (${t9a.length === 9 ? sql`right(regexp_replace(phone, '\\D', '', 'g'), 9) = ${t9a}` : sql`phone = ${from}`}) limit 1`;
    if (dup) return { result: 'duplicate' };
    t0 = at;
  }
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
  // כמה תלמידים עם אותו מספר: אם רק אחד מהם עוד לא ענה (האחרים כבר סומנו) — זה כנראה הוא
  if (matches.length > 1) {
    const open = matches.filter((m) => m.status === 'לא ענה');
    if (open.length === 1) matches = open;
  }
  if (matches.length > 1) {
    await save('multi', { student: matches.map((m) => `${m.last_name} ${m.first_name}`).join(' / ') });
    return { result: 'multi' };
  }
  const e = matches[0];
  const name = `${e.last_name} ${e.first_name}`;
  // אותה הודעה הגיעה בשתי דרכים (SMS + התראת אפליקציית ההודעות / קריאה רטרואקטיבית) — נקלטת פעם אחת.
  // רק אם אין ביניהן הודעה אחרת של התלמיד ("בישוב" → "2" → "בישוב" הוא תיקון, לא כפילות).
  const near = await sql<{ at: Date; text: string }[]>`select at, text from sms_inbox where review_id = ${review.id} and student_id = ${e.student_id}
    and abs(extract(epoch from (at - ${t0}))) < 60`;
  const tt = new Date(t0).getTime();
  const between = (a: number) => near.some((x) => x.text !== body && (new Date(x.at).getTime() - a) * (new Date(x.at).getTime() - tt) < 0);
  if (near.some((x) => x.text === body && !between(new Date(x.at).getTime()))) return { result: 'duplicate' };
  // ניסוח חופשי (לא רק 1 / 2): Gemini מבין את התשובה ומנסח את הסיבה בגוף שלישי — רק כשהתלמיד בכלל ניתן לשינוי
  // תלמיד יכול לתקן את עצמו ב-SMS נוסף ("קפיצת הדרך") — כל עוד הסטטוס שלו בא מ-SMS (גם תשובה לא ברורה שהמזכירות אישרה).
  // מה שהמזכירות סימנה בעצמה (נוכח / חסר בלחיצה וכו') — לא משתנה מ-SMS.
  const fromSms = (e.updated_by || '').startsWith(AUTO_BY);
  const changeable = e.status === 'לא ענה' || (fromSms && (e.status === 'נוכח' || e.status === 'בישוב' || e.status === 'חסר'));
  // תשובה קצרה וחד-משמעית ("1", "2", "בישוב", "מחוץ לישוב") — לפי הכללים הקבועים, מיד, בלי Gemini.
  // כל השאר (ניסוח חופשי) — לא פונים ל-Gemini בזמן אמת: ההודעה ממתינה, והמזכירות מפעילה ניתוח מרוכז
  // בלחיצה אחת (analyzePending) — קריאה אחת לכל ההודעות, יציב ורחוק מהמכסה החינמית.
  // בלי מפתח Gemini — נשארים הכללים (כמו קודם).
  const simple = /^\s*[12١٢]\s*[.!]?\s*$/.test(body) || (!!parsed && !note && body.replace(/\s+/g, ' ').trim().split(' ').length <= 3);
  if (!simple && (await geminiKey().catch(() => ''))) {
    parsed = null; note = '';
    await save('unclear', { student_id: e.student_id, student: name, prev: e.status, aiWait: true });
    return { result: 'unclear', student: name, queued: true };
  }
  if (!parsed) {
    await save('unclear', { student_id: e.student_id, student: name, prev: e.status });
    return { result: 'unclear', student: name };
  }
  // מסמנים רק מי שעוד "לא ענה", או מי שסומן קודם מ-SMS (התלמיד תיקן את עצמו) — ורק אם לא הגיעה בינתיים הודעה חדשה יותר שכבר סימנה
  const [u] = changeable ? await sql`
    update entries set status = ${parsed}, note = ${parsed === 'חסר' ? note : ''}, updated_at = clock_timestamp(), updated_by = ${AUTO_BY}
    where review_id = ${review.id} and student_id = ${e.student_id}
      and (status = 'לא ענה' or (starts_with(coalesce(updated_by, ''), ${AUTO_BY}) and status in ('נוכח', 'בישוב', 'חסר')))
      and not ${newerSql(sql, review.id, e.student_id, t0)}
    returning status` : [];
  if (!u) {
    const [cur] = await sql`select status, ${newerSql(sql, review.id, e.student_id, t0)} as newer from entries where review_id = ${review.id} and student_id = ${e.student_id}`;
    const newerSms = !!cur?.newer;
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
 * ניתוח מרוכז (כפתור במסך הביקורת): כל ההודעות בניסוח חופשי שממתינות — בקריאה אחת ל-Gemini.
 * לכל תלמיד קובעת ההודעה האחרונה שהובנה; הודעות קודמות שלו נשמרות בהיסטוריה ("לא שונה").
 * מה שלא הובן — נשאר כרטיסייה לאישור ידני. סימון ידני של המזכירות לא משתנה (כרטיסייה עם מה שזוהה).
 */
export async function analyzePending(reviewId: number) {
  const sql = await db();
  // נעילה קצרה: לחיצה כפולה / שני מכשירים — לא שולחים פעמיים
  const [lk] = await sql`insert into ai_block (model, until) values (${'_batch' + reviewId}, now() + interval '90 seconds')
    on conflict (model) do update set until = excluded.until where ai_block.until < now() returning 1`;
  if (!lk) return { error: 'הניתוח כבר רץ — עוד רגע' };
  try {
    type P = { id: number; at: Date; review_id: number; student_id: string | null; text: string };
    const rows = await sql<P[]>`select id, at, review_id, student_id, text from sms_inbox
      where review_id = ${reviewId} and ai_wait and not handled and result = 'unclear' order by at`;
    let applied = 0, unclear = 0, conflict = 0;
    for (let i = 0; i < rows.length; i += 40) {
      const chunk = rows.slice(i, i + 40);
      const out = await aiBatch(chunk.map((m) => String(m.text || '')));
      if ('error' in out) return { error: out.error, retryIn: out.retryIn, applied, unclear, conflict, left: rows.length - i };
      // מה שלא הובן — נשאר לאישור ידני, בלי "ממתין"
      const done = chunk.map((m, k) => ({ m, ai: out.results[k] }));
      await sql`update sms_inbox set ai_wait = false, ai_tries = ai_tries + 1, via = 'ai' where id in ${sql(chunk.map((m) => m.id))}`;
      unclear += done.filter((d) => !d.ai.status).length;
      // לכל תלמיד: רק ההודעה האחרונה שהובנה מסמנת; הקודמות — להיסטוריה
      const lastOf = new Map<string, number>();
      done.forEach((d, k) => { if (d.ai.status && d.m.student_id) lastOf.set(d.m.student_id, k); });
      for (const [k, d] of done.entries()) {
        if (!d.ai.status || !d.m.student_id) continue;
        if (lastOf.get(d.m.student_id) !== k) {
          // prev_status ריק = "הוחלפה בהודעה מאוחרת יותר" (בהיסטוריה של "סומנו לבד")
          await sql`update sms_inbox set result = 'kept', parsed = ${d.ai.status}, note = ${d.ai.note || null}, prev_status = null
            where id = ${d.m.id} and not handled and result = 'unclear'`;
          continue;
        }
        const r = await applyAi(d.m, d.ai);
        if (r === 'applied') applied++; else if (r === 'conflict') conflict++;
      }
    }
    return { ok: true, total: rows.length, applied, unclear, conflict };
  } finally {
    await sql`delete from ai_block where model = ${'_batch' + reviewId}`.catch(() => {});
  }
}

/** Gemini הבין תשובה מהתור — מסמנים (רק אם עדיין "לא ענה" או סומן קודם מ-SMS, ורק בביקורת פתוחה) */
async function applyAi(m: { id: number; at: Date; review_id: number; student_id: string | null }, ai: AiReply): Promise<'applied' | 'conflict' | 'kept' | undefined> {
  if (!m.student_id || !ai.status) return;
  const sql = await db();
  const note = ai.status === 'חסר' ? ai.note : '';
  const [u] = await sql`
    update entries e set status = ${ai.status}, note = ${note}, updated_at = clock_timestamp(), updated_by = ${AUTO_BY}
    from reviews r
    where e.review_id = ${m.review_id} and e.student_id = ${m.student_id} and r.id = e.review_id and r.status = 'open'
      and (e.status = 'לא ענה' or (starts_with(coalesce(e.updated_by, ''), ${AUTO_BY}) and e.status in ('נוכח', 'בישוב', 'חסר')))
      and not ${newerSql(sql, m.review_id, m.student_id, m.at)}   -- יש הודעה מאוחרת יותר שכבר קבעה
      and exists (select 1 from sms_inbox where id = ${m.id} and not handled)
    returning e.status`;
  if (!u) {
    // לא סומן: או שהודעה חדשה יותר כבר קבעה (kept), או סתירה לסימון ידני — נשארת כרטיסייה לאישור, עם מה שזוהה
    const [cur] = await sql`select status, ${newerSql(sql, m.review_id, m.student_id, m.at)} as newer from entries where review_id = ${m.review_id} and student_id = ${m.student_id}`;
    const newerSms = !!cur?.newer;
    const conflict = !newerSms && cur && cur.status !== ai.status;
    await sql`update sms_inbox set result = ${conflict ? 'unclear' : 'kept'}, parsed = ${ai.status}, via = 'ai', note = ${note || null},
      prev_status = ${cur?.status ?? null} where id = ${m.id} and not handled and result = 'unclear'`;
    return conflict ? 'conflict' : 'kept';
  }
  await sql`update sms_inbox set result = 'applied', parsed = ${ai.status}, via = 'ai', note = ${note || null}
    where id = ${m.id} and not handled and result = 'unclear'`;
  if (u) {
    await audit(AUTO_BY, 'sms-reply-mark', { reviewId: m.review_id, student: m.student_id, status: ai.status, queued: true });
    await sql`update sms_inbox set handled = true where review_id = ${m.review_id} and student_id = ${m.student_id} and id <> ${m.id} and result in ('unclear', 'multi') and not handled and at < ${m.at}`;
  }
  return 'applied';
}

/** התשובות של הביקורת הפתוחה — לפס במסך הביקורת */
export async function reviewReplies(reviewId: number) {
  const sql = await db();
  // כרטיסיית "מספר לא מוכר" / "אחד מ:" שהשולח שלה כבר סומן אוטומטית (אותו מספר או אותו שם, מאותה שעה ואילך) — כבר לא לטיפול
  await sql`update sms_inbox x set handled = true
    where x.review_id = ${reviewId} and not x.handled and x.result in ('unknown', 'multi')
      and exists (
        select 1 from sms_inbox a join entries e on e.review_id = a.review_id and e.student_id = a.student_id
        where a.review_id = x.review_id and a.result = 'applied' and a.at >= x.at - interval '3 minutes'
          and (
            (x.result = 'multi' and position(a.student in x.student) > 0)
            or (x.result = 'unknown' and length(regexp_replace(x.phone, '\\D', '', 'g')) >= 9
                and right(regexp_replace(x.phone, '\\D', '', 'g'), 9) = right(regexp_replace(e.phone, '\\D', '', 'g'), 9))
            or (x.result = 'unknown' and x.phone like 'שם:%' and position(e.last_name in x.phone) > 0 and position(e.first_name in x.phone) > 0)
          ))`.catch(() => {});
  return sql`
    select id, at, phone, text, student_id, student, parsed, result, prev_status, handled, via, note, channel, ai_wait from sms_inbox
    where review_id = ${reviewId} order by at desc limit 2000`;   // לא 100: בביקורת גדולה "סומנו לבד" נספר ממה שנקלט, וחיתוך הסתיר חלק
}

/** תשובה לא ברורה: המזכירות בוחרת מה לסמן (או מתעלמת) */
export async function resolveReply(id: number, status: string | null, user: string) {
  const sql = await db();
  const [m] = await sql`select review_id, student_id, text, parsed, note from sms_inbox where id = ${id}`;
  if (!m) throw new Error('ההודעה לא נמצאה');
  if (status && m.student_id) {
    const rows = await sql`
      update entries e set status = ${status}, note = ${status === 'חסר' ? (m.parsed === 'חסר' && m.note ? m.note : reasonOf(m.text)) : ''}, updated_at = clock_timestamp(),
        updated_by = ${status === 'בישוב' || status === 'חסר' ? `${AUTO_BY} (${user})` : user}
      from reviews r where e.review_id = ${m.review_id} and e.student_id = ${m.student_id} and r.id = e.review_id and r.status = 'open'
      returning e.student_id`;
    if (!rows.length) throw new Error('הביקורת כבר נסגרה');
  }
  await sql`update sms_inbox set handled = true where id = ${id}`;
}

/** לבדיקה בהגדרות: מתי הגיעה ההודעה האחרונה, והאחרונות */
export async function inboxStatus() {
  const sql = await db();
  const rows = await sql`select at, phone, text, student, parsed, result, via, note, channel from sms_inbox order by at desc limit 8`;
  return rows;
}
