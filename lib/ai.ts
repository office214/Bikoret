import { db } from './db';
import { getSetting, setSetting } from './secure';

/*
 * Gemini (Google AI Studio) — הבנת תשובות SMS של תלמידים בניסוח חופשי, וניסוח ההערה בגוף שלישי.
 * המפתח נשמר מוצפן בהגדרות (או במשתנה סביבה GEMINI_API_KEY). בלי מפתח — המערכת עובדת לפי הכללים הקבועים.
 * בניתוח SMS נשלח רק טקסט ההודעה, בלי שם ובלי מספר טלפון.
 * חריג (באישור המשתמש): סימון נוכחים בקול — נשלחים שמות התלמידים בביקורת (שם ומשפחה בלבד) כדי לזהות מתוכם.
 */

const KEY = 'gemini_key';
/**
 * לפי הסדר; אם דגם עמוס (503/429), לא קיים (404) או לא עונה בזמן — עוברים לבא.
 * "חשיבה" כבויה / מינימלית: לשאלה כזו היא לא נחוצה, ובלעדיה התשובה מגיעה תוך שנייה-שתיים
 * (עם חשיבה מלאה הדגם לפעמים לוקח יותר מ-9 שניות — ואז אפליקציית הטלפון מוותרת לפני שהשרת עונה).
 * דגמי 3 ומעלה: thinkingLevel; דגמי 2.5: thinkingBudget. הכינויים ‎-latest‏ — מנסים thinkingLevel, ואם נדחה — בלי.
 */
type Think = { thinkingLevel: string } | { thinkingBudget: number } | null;
const MODELS: { model: string; think: Think; cap?: number }[] = [
  { model: 'gemini-flash-latest', think: { thinkingLevel: 'low' }, cap: 3500 },   // הדגם הזה לא מקבל minimal; לפעמים איטי — לא מחכים לו יותר מדי
  { model: 'gemini-flash-lite-latest', think: { thinkingLevel: 'minimal' } },
  { model: 'gemini-2.5-flash', think: { thinkingBudget: 0 } },
  { model: 'gemini-2.5-flash-lite', think: { thinkingBudget: 0 } },
];
/**
 * מד קצב: כמה קריאות לדקה לכל דגם (קצת מתחת למכסה החינמית של Google, ליתר ביטחון).
 * אם Google בכל זאת מחזיר 429 — הוא גם אומר כמה לחכות (retryDelay), והדגם נחסם בדיוק לזמן הזה.
 */
const RPM: Record<string, number> = { 'gemini-flash-latest': 8, 'gemini-flash-lite-latest': 13, 'gemini-2.5-flash': 8, 'gemini-2.5-flash-lite': 13 };

/** בעוד כמה מילישניות הדגם פנוי (0 = עכשיו) */
async function freeIn(model: string): Promise<number> {
  const sql = await db();
  const [b] = await sql`select extract(epoch from (until - now())) * 1000 as ms from ai_block where model = ${model} and until > now()`;
  if (b) return Math.ceil(Number(b.ms));
  const calls = await sql`select at from ai_calls where model = ${model} and at > now() - interval '60 seconds' order by at`;
  if (calls.length < (RPM[model] ?? 8)) return 0;
  return Math.max(0, new Date(calls[calls.length - (RPM[model] ?? 8)].at).getTime() + 60_000 - Date.now()) + 200;
}
async function noteCall(model: string) {
  const sql = await db();
  await sql`insert into ai_calls (model) values (${model})`;
  if (Math.random() < 0.05) await sql`delete from ai_calls where at < now() - interval '1 hour'`;
}
async function blockFor(model: string, ms: number) {
  const sql = await db();
  await sql`insert into ai_block (model, until) values (${model}, now() + make_interval(secs => ${ms / 1000}))
    on conflict (model) do update set until = greatest(ai_block.until, excluded.until)`;
}
/** בעוד כמה זמן אפשר לפנות ל-Gemini בכלל (הדגם הראשון שמתפנה) */
export async function aiFreeIn(): Promise<number> {
  const all = await Promise.all(MODELS.map((m) => freeIn(m.model).catch(() => 0)));
  return Math.min(...all);
}

/** כל הניסיונות יחד — כדי שהשרת יענה לטלפון בזמן (האפליקציה מחכה 12 שניות) */
const BUDGET_MS = 8000;
/** דגם אחד לא מקבל יותר מזה — שיישאר זמן לדגם הבא אם הוא תקוע */
const PER_MODEL_MS = 4500;
const BUSY = [404, 429, 500, 503];

export async function geminiKey(): Promise<string> {
  return process.env.GEMINI_API_KEY || (await getSetting(KEY));
}
export async function saveGeminiKey(k: string, by: string) {
  await setSetting(KEY, k.trim(), by);
}

/**
 * קריאה ל-Gemini (ה-API הרגיל של Google, לא התואם ל-OpenAI).
 * המפתח נשלח בכותרת x-goog-api-key — כך עובדים גם המפתחות הישנים (AIza…) וגם החדשים (AQ.…);
 * אם Google לא מקבל אותו בכותרת — מנסים שוב כפרמטר ?key= בכתובת. (לא Bearer: עם מפתח AQ. זה דווקא נכשל.)
 */
async function gfetch(model: string, key: string, body: object, ms = 9000): Promise<Response> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const go = (u: string, headers: Record<string, string>) => fetch(u, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(ms), cache: 'no-store',
  });
  const r = await go(url, { 'x-goog-api-key': key });
  if (r.status !== 401 && r.status !== 403) return r;
  const r2 = await go(`${url}?key=${encodeURIComponent(key)}`, {});
  return r2.ok ? r2 : r;     // נכשל בשתי הדרכים — מחזירים את התשובה הראשונה (עם הסיבה המקורית)
}

export type AiReply = { status: 'נוכח' | 'בישוב' | 'חסר' | null; note: string };

const PROMPT = `אתה עוזר למזכירות של ישיבה גבוהה שנמצאת בתוך יישוב קטן. המטרה: להבין מתשובה קצרה של תלמיד היכן הוא היה בזמן ביקורת הנוכחות.

## הרקע
- בזמן סדר לימוד המזכירות עוברת בבית המדרש ומסמנת מי נוכח. כל תלמיד שלא נראה בבית המדרש מקבל SMS: "היכן אתה? 1 = בישוב, 2 = מחוץ לישוב (אפשר לכתוב סיבה)".
- לפעמים ה-SMS נשלח באיחור ושואל היכן היה בזמן הביקורת — אז התשובה בלשון עבר, וזה אותו דבר.
- התשובה נקבעת לפי ה*מקום* שבו התלמיד היה, לא לפי האם הוא "צדק" או קיבל אישור. אין לך תפקיד לשפוט.
- התשובות מגיעות לראש הישיבה, לכן ההערה צריכה להיות עניינית ומכובדת.
- תלמיד יכול לשלוח כמה הודעות; כל הודעה נבחנת לבד, וההודעה האחרונה קובעת. אם בהודעה עצמה הוא מתקן את עצמו ("טעות, אני בחוץ") — הקובע הוא מה שכתב בסוף.

## המקום
- הישיבה נמצאת ביישוב מצפה יריחו (ליד ירושלים). "היישוב" = מצפה יריחו.
- כל עיר או יישוב אחר בארץ (ירושלים, בני ברק, טבריה, צפת, בית שמש, מעלה אדומים, כפר אדומים, קיבוץ כלשהו וכו') ובחו"ל — מחוץ ליישוב, כלומר "חסר". יוצא מן הכלל רק כלל 15 הדקות למטה, כשהוא כתוב במפורש.
- גם אם אינך מכיר את שם המקום — אם ברור שזה מקום אחר ולא מצפה יריחו, זה "חסר".

## הסטטוסים
### "נוכח" — בבית המדרש עצמו
- הוא כותב שהוא *נמצא* בבית המדרש, או שהיה בו בזמן הביקורת ("אני בבית מדרש", "בביהמ\"ד", "הייתי בבית המדרש כל הזמן", "אני יושב פה ליד העמוד", "אני בבית המדרש, לא ראית אותי?") — "נוכח".
- רק כשהוא *בתוך* בית המדרש. "מגיע לבית המדרש", "בדרך לבית המדרש", "עוד רגע בביהמ\"ד", "ליד בית המדרש" — זה "בישוב", לא "נוכח".
- "לא בבית המדרש" — כמובן לא "נוכח" (לפי שאר ההודעה).
- בית מדרש בעיר אחרת ("בבית המדרש בירושלים", "בבית מדרש אחר בבני ברק") — לפי המקום: "חסר".

### "בישוב" — לא בבית המדרש, אבל בתוך היישוב או ממש קרוב
- כל מקום בשטח הישיבה שאינו בית המדרש: חדר, פנימייה, דירה, חדר אוכל, מטבח, חדר קפה, ספרייה, כיתה, שיעור, חברותא בחדר אחר, משרד, מקלחת, כביסה, חצר, מגרש, חדר כושר, מקווה.
- כל מקום ביישוב: בית כנסת אחר / מניין ביישוב, מכולת, מרפאה ביישוב, אצל משפחה או רב ביישוב, עבודה או התנדבות ביישוב, ברחוב, בטרמפיאדה של היישוב, בשער / בכניסה.
- ישן, נח, חולה בחדר, מתקלח, אוכל, עושה כביסה, מדבר בטלפון — כשהוא ביישוב/בישיבה (גם אם לא כתב "ביישוב" במפורש, "בחדר" או "ישנתי" מספיקים).
- בדרך לבית המדרש / "עוד רגע מגיע" / "כבר מגיע" / "תכף בביהמ\"ד" / "הגעתי עכשיו" / "אני ליד" — היה קרוב, לכן "בישוב". שים לב: "מגיע לבית המדרש" או "בדרך לבית המדרש" זה *לא* "אני בבית המדרש" — זה "בישוב".
- פתיחה של נימוס או שאלה ("מה נשמע?", "שלום", "סליחה על האיחור") לא משנה את התשובה — מתייחסים לשאר ההודעה.
- כלל 15 הדקות: אם מובן במפורש שהוא יכול להגיע לישיבה תוך 15 דקות לכל היותר ("10 דקות מהישיבה", "תוך רבע שעה אני שם", "בטרמפ, 5 דק'") — "בישוב", גם אם כרגע מחוץ ליישוב.
- תשובה "1" (גם "אחת", "אחד", "1️⃣", "one", "ראשון", "ביישוב", "בישוב תודה").
- בספק בין "בישוב" ל"לא ברור" כשהוא מציין מקום ביישוב או קרוב — "בישוב".

### "חסר" — מחוץ ליישוב, או שלא יגיע
- בבית אצל ההורים / בעיר אחרת, בנסיעה, באוטובוס, ברכבת, בטרמפ רחוק, בדרך חזרה מעיר אחרת (יותר מ-15 דקות או לא ידוע כמה).
- אירוע מחוץ ליישוב: חתונה, שבע ברכות, בר מצווה, ברית, הלוויה, ניחום אבלים, יום הולדת, טיול, נופש.
- רופא, בית חולים, טיפול, בדיקות, קופת חולים, משרד ממשלתי, בנק, צבא, מילואים, לשכת גיוס, טסט, נהיגה, קניות בעיר, סידורים בחוץ, עבודה מחוץ ליישוב.
- "יצאתי באישור", "קיבלתי אישור מהר\"מ / מהמשגיח", "אני בחופש", "שבת בבית", "בבין הזמנים", "בחו\"ל" — חסר (האישור הולך להערה).
- כל מי שכותב שהוא לא יגיע / לא יוכל להגיע / לא יספיק / ביטל / נתקע — "חסר", גם בלי לכתוב איפה הוא, וגם אם כתב קודם שהוא בדרך. אין מצב של "ביישוב אבל לא מגיע".
- תשובה "2" (גם "שתיים", "שניים", "2️⃣", "two", "מחוץ", "בחוץ", "לא בישוב", "off").
- אם כתוב "ביישוב" אבל המקום שהוא מתאר הוא בבירור מחוץ ליישוב (עיר אחרת, בית ההורים בעיר אחרת) — "חסר".

### "לא ברור" — רק במקרים האלה
- אין בהודעה שום מידע על מקום או על הגעה: שאלה ("מה?", "מי זה?", "למה שלחתם?"), "אוקיי", "קיבלתי", "תודה", אימוג'י בלבד, הודעה ריקה או מקוטעת.
- הודעה שסותרת את עצמה בלי תיקון ברור, או שנשלחה בבירור בטעות (הודעה שמיועדת למישהו אחר).
- הורה או חבר עונה במקום התלמיד — לפי התוכן כרגיל; "לא ברור" רק אם אין בה מקום.

## ההערה (note)
- רק כש-status הוא "חסר" והתלמיד כתב סיבה או מקום. אחרת — מחרוזת ריקה.
- עד 6 מילים, בגוף שלישי זכר, על התלמיד ("בחתונה של אחיו", "במילואים", "יצא באישור המשגיח").
- רק העובדה: בלי שם, בלי המילים "מחוץ לישוב", בלי "סליחה", רגשות, הסברים, בדיחות, סלנג או לשון לא ראויה.
- רפואי רגיל (לא מרגיש טוב, חולה, תור לרופא, רופא שיניים, בדיקה) — לכתוב בפשטות כמו שהוא: "לא מרגיש טוב", "חולה", "אצל רופא", "אצל רופא שיניים".
- "סיבה רפואית" — רק כשזה רגיש באמת (ניתוח, אשפוז, מחלה קשה, פרט רפואי אישי). אחרת לא — זה נשמע רציני מדי.
- פרטים רגישים אחרים — בכלליות בלבד: משפחתי אישי ← "עניין משפחתי"; פרטים אינטימיים או אישיים מדי — לא לכתוב, רק "עניין אישי".
- אירוע משמח או רשמי אפשר לכתוב כמו שהוא ("בחתונת בן דודו", "בבר מצווה של אחיו", "בלשכת הגיוס").
- אל תמציא פרטים שלא נכתבו.

## איך התלמידים כותבים
מהר, מהטלפון: שגיאות כתיב, מילים מחוברות ("אניבישיבה", "לאאוכל"), בלי פיסוק, קיצורים (ביהמ"ד, בית"מ, ישוב/יישוב, חו"ל, ר"מ, משגיח, אבא/אמא, דק', שעה), סלנג ("וואלה", "סבבה", "אחי", "יאללה", "תכף"), אנגלית או עברית באותיות לטיניות ("ani bayishuv"), אימוג'ים. הבן את הכוונה.

## דוגמאות
"1" ← בישוב
"אניבישיבה עוד רגע מגיע לבית המדרש" ← בישוב
"לומד בחדר קפה" ← בישוב
"בחדר, ישנתי" ← בישוב
"חולה, שוכב בחדר" ← בישוב
"הייתי במקלחת" ← בישוב
"במכולת, תכף חוזר" ← בישוב
"בבית כנסת של היישוב" ← בישוב
"אצל הרב בבית" ← בישוב
"הגעתי עכשיו" ← בישוב
"מה נשמע? עוד רגע מגיע לבית מדרש." ← בישוב
"תכף בביהמ״ד" ← בישוב
"בדרך לבית המדרש" ← בישוב
"בטרמפ, 10 דקות מהישיבה" ← בישוב
"מגיע תוך רבע שעה" ← בישוב
"ani bayishuv" ← בישוב
"2" ← חסר, note: ""
"בבית" ← חסר, note: ""
"אני בחתונה של אחי" ← חסר, note: "בחתונה של אחיו"
"באוטובוס, מגיע בעוד שעה" ← חסר, note: "באוטובוס בדרך לישיבה"
"נסעתי הביתה כי אבא שלי חולה" ← חסר, note: "נסע הביתה, עניין משפחתי"
"אני בבית כי אחי מתחתן מחר ויש לנו המון סידורים לעשות לפני" ← חסר, note: "בהכנות לחתונת אחיו"
"הלכתי לרופא שיניים כואב לי נורא" ← חסר, note: "אצל רופא שיניים"
"לא מרגיש טוב נשארתי בבית" ← חסר, note: "לא מרגיש טוב"
"אני בבית חולים אחרי ניתוח" ← חסר, note: "סיבה רפואית"
"יצאתי באישור של המשגיח לסידורים" ← חסר, note: "יצא באישור המשגיח"
"במילואים" ← חסר, note: "במילואים"
"תקשיב אני בברית פה בטבריה וזה מזה מרגש." ← חסר, note: "בברית בטבריה"
"אני בירושלים" ← חסר, note: "בירושלים"
"בכפר אדומים אצל דודה" ← חסר, note: "אצל קרובי משפחה"
"נתקעתי במעלה אדומים, אין טרמפים" ← חסר, note: "נתקע במעלה אדומים"
"וואי בסוף יש לי יציאת חירום ולא אוכל להגיע" ← חסר, note: "יציאת חירום"
"לא אספיק להגיע, סליחה" ← חסר, note: ""
"הייתי בדרך אבל הטרמפ נתקע, לא אגיע" ← חסר, note: "נתקע בדרך"
"אני בישוב. טעות, אני בירושלים" ← חסר, note: "בירושלים"
"אני בבית המדרש" ← נוכח
"הייתי בביהמ״ד כל הזמן" ← נוכח
"אני פה בבית מדרש ליד העמוד, לא ראית?" ← נוכח
"אניבביהמד" ← נוכח
"עוד רגע בבית המדרש" ← בישוב
"לא בבית המדרש, בחדר" ← בישוב
"בבית המדרש בבני ברק" ← חסר, note: "בבני ברק"
"מה זה?" ← לא ברור
"👍" ← לא ברור
"אוקיי" ← לא ברור`;

/** null = לא הצליח (אין מפתח / שגיאה) — אז ממשיכים לפי הכללים הקבועים */
export async function aiReply(text: string, keyOverride?: string): Promise<AiReply | null> {
  const key = keyOverride || (await geminiKey());
  if (!key || !text.trim()) return null;
  const body = {
    contents: [{ role: 'user', parts: [{ text: `${PROMPT}\n\nהתשובה של התלמיד:\n"""${text.slice(0, 500)}"""` }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { status: { type: 'STRING', enum: ['נוכח', 'בישוב', 'חסר', 'לא ברור'] }, note: { type: 'STRING' } },
        required: ['status', 'note'],
      },
    },
  };
  const end = Date.now() + BUDGET_MS;
  const withThink = (t: Think) => (t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body);
  for (const { model, think, cap } of MODELS) {
    if ((await freeIn(model).catch(() => 0)) > 0) continue;   // הדגם במכסה כרגע — לא "שורפים" עליו ניסיון
    let t: Think = think;
    for (let tries = 0; tries < 2; tries++) {
      const left = end - Date.now();
      if (left < 1500) return null;                         // נגמר הזמן — ממשיכים בלי Gemini (לפי הכללים / לאישור המזכירות)
      try {
        await noteCall(model).catch(() => {});
        const r = await gfetch(model, key, withThink(t), Math.min(left, cap ?? PER_MODEL_MS));
        if (r.ok) {
          const j = await r.json();
          const out = JSON.parse(j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
          const status = out.status === 'נוכח' || out.status === 'בישוב' || out.status === 'חסר' ? out.status : null;
          console.info('[gemini] ok', model, `${Date.now() - (end - BUDGET_MS)}ms`, status ?? 'לא ברור');
          return { status, note: status === 'חסר' ? String(out.note || '').trim().slice(0, 60) : '' };
        }
        const full = await r.text();
        const msg = full.slice(0, 200);
        console.warn('[gemini]', model, r.status, msg);
        // Google אומר כמה לחכות — חוסמים את הדגם בדיוק לזמן הזה (ובלי זה: דקה). עומס רגעי (503) — 10 שניות.
        if (r.status === 429) {
          const d = full.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
          await blockFor(model, d ? Number(d[1]) * 1000 + 500 : 60_000).catch(() => {});
        } else if (r.status === 503) await blockFor(model, 10_000).catch(() => {});
        else if (r.status === 404) await blockFor(model, 3_600_000).catch(() => {});   // הדגם לא קיים (הוצא משימוש) — לא מנסים שעה
        // הדגם לא מכיר את הגדרת החשיבה — אותו דגם שוב, בלי ההגדרה
        if (r.status === 400 && t && /think/i.test(msg)) { t = 'thinkingLevel' in t && t.thinkingLevel === 'minimal' ? { thinkingLevel: 'low' } : null; continue; }
        if (BUSY.includes(r.status) || r.status === 400) break;   // עמוס / לא זמין — הדגם הבא
        return null;                                               // מפתח לא תקין וכו' — אין טעם לנסות עוד
      } catch (e) { console.warn('[gemini]', model, e instanceof Error ? e.message : e); break; }
    }
  }
  return null;
}

/**
 * ניתוח מרוכז: כל התשובות שממתינות — בקריאה אחת ל-Gemini (במקום קריאה לכל הודעה).
 * כך גם 30 תשובות הן קריאה אחת, רחוק מאוד מהמכסה החינמית. מופעל ידנית מכפתור במסך הביקורת.
 * נשלח רק טקסט ההודעות (ממוספר), בלי שמות ובלי מספרי טלפון.
 * תוצאה: results לפי הסדר, או error (+ retryIn במילישניות אם Google אמר כמה לחכות).
 */
export type AiBatch = { results: AiReply[]; model: string } | { error: string; retryIn?: number };
const BATCH_PROMPT = `\n\n---\nלהלן כמה תשובות של תלמידים שונים (כל אחת עם מספר). נתח כל תשובה בנפרד, לפי כל ההוראות למעלה, בלי לערבב ביניהן.
החזר מערך JSON עם איבר אחד לכל תשובה: n (המספר שלה), status, note.`;

export async function aiBatch(texts: string[], keyOverride?: string): Promise<AiBatch> {
  const key = keyOverride || (await geminiKey());
  if (!key) return { error: 'לא הוגדר מפתח Gemini (ניהול ← הודעות SMS)' };
  if (!texts.length) return { results: [], model: '' };
  const list = texts.map((t, i) => `${i + 1}. """${String(t || '').replace(/"""/g, '"').slice(0, 500)}"""`).join('\n');
  const body = {
    contents: [{ role: 'user', parts: [{ text: `${PROMPT}${BATCH_PROMPT}\n\n${list}` }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { n: { type: 'INTEGER' }, status: { type: 'STRING', enum: ['נוכח', 'בישוב', 'חסר', 'לא ברור'] }, note: { type: 'STRING' } },
          required: ['n', 'status', 'note'],
        },
      },
    },
  };
  let retryIn = 0;
  let last = '';
  for (const { model, think } of MODELS) {
    let t: Think = think && 'thinkingLevel' in think ? { thinkingLevel: 'low' } : think;
    for (let tries = 0; tries < 2; tries++) {
      const started = Date.now();
      try {
        await noteCall(model).catch(() => {});
        const b = t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body;
        const r = await gfetch(model, key, b, 40_000);
        if (r.ok) {
          const j = await r.json();
          const arr = JSON.parse(j?.candidates?.[0]?.content?.parts?.[0]?.text || '[]') as { n: number; status: string; note: string }[];
          const results: AiReply[] = texts.map(() => ({ status: null, note: '' }));
          for (const o of Array.isArray(arr) ? arr : []) {
            const i = Number(o?.n) - 1;
            if (!(i >= 0 && i < texts.length)) continue;
            const status = o.status === 'נוכח' || o.status === 'בישוב' || o.status === 'חסר' ? o.status : null;
            results[i] = { status, note: status === 'חסר' ? String(o.note || '').trim().slice(0, 60) : '' };
          }
          console.info('[gemini-batch] ok', model, `${Date.now() - started}ms`, texts.length);
          return { results, model };
        }
        const full = await r.text();
        last = `${r.status}`;
        console.warn('[gemini-batch]', model, r.status, full.slice(0, 200));
        if (r.status === 429) {
          const d = full.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
          const ms = d ? Number(d[1]) * 1000 + 500 : 60_000;
          retryIn = retryIn ? Math.min(retryIn, ms) : ms;
          await blockFor(model, ms).catch(() => {});
        } else if (r.status === 404) await blockFor(model, 3_600_000).catch(() => {});
        if (r.status === 400 && t && /think/i.test(full)) { t = null; continue; }
        if (BUSY.includes(r.status) || r.status === 400) break;
        return { error: `Google דחה את הבקשה (${r.status}) — בדוק את מפתח Gemini בניהול` };
      } catch (e) { last = e instanceof Error ? e.message : String(e); console.warn('[gemini-batch]', model, last); break; }
    }
  }
  return { error: `Gemini עמוס כרגע (${last || 'אין תשובה'})`, retryIn: retryIn || undefined };
}

/** בדיקת מפתח מההגדרות: מחזיר את מה ש-Gemini הבין מתשובה לדוגמה, או הודעת שגיאה */
export type KeyTest = { ok: boolean; saveKey: boolean; result?: AiReply; error?: string };

/**
 * בדיקת מפתח מההגדרות. saveKey = Google קיבל את המפתח (גם אם כל הדגמים עמוסים כרגע — אז שומרים ומודיעים).
 * מחזיר את מה ש-Gemini הבין מתשובה לדוגמה.
 */
export async function testGemini(key: string): Promise<KeyTest> {
  const k = key || (await geminiKey());
  if (!k) return { ok: false, saveKey: false, error: 'לא הוגדר מפתח' };
  let r: Response | null = null;
  for (const { model } of MODELS) {
    r = await gfetch(model, k, { contents: [{ parts: [{ text: 'ok' }] }] }).catch(() => null);
    if (r && !BUSY.includes(r.status)) break;
  }
  if (!r) return { ok: false, saveKey: false, error: 'אין חיבור ל-Google' };
  if (!r.ok) {
    // הסיבה כפי ש-Google כתב אותה (message + reason), למשל API_KEY_INVALID / SERVICE_DISABLED
    const raw = await r.text().catch(() => '');
    let detail = '';
    try {
      const e = JSON.parse(raw).error || {};
      const reason = (e.details || []).map((d: { reason?: string }) => d.reason).filter(Boolean).join(', ');
      detail = [e.status, reason, String(e.message || '').slice(0, 220)].filter(Boolean).join(' · ');
    } catch { detail = raw.slice(0, 220); }
    console.warn('[gemini-test]', r.status, detail);
    if (r.status === 429 || r.status === 503 || r.status === 500) {
      return { ok: false, saveKey: true, error: `המפתח תקין ונשמר ✓ — אבל Gemini עמוס כרגע (${r.status}). אין צורך לעשות כלום: עד שיתפנה התשובות מזוהות לפי הכללים הקבועים. אפשר ללחוץ "בדיקת המפתח השמור" בעוד כמה דקות.` };
    }
    return { ok: false, saveKey: false, error: `${[400, 401, 403].includes(r.status) ? 'Google לא קיבל את המפתח' : 'שגיאה'} (${r.status}${detail ? ': ' + detail : ''})` };
  }
  const result = await aiReply('2 - אני בחתונה של אחי בבני ברק', k);
  return result ? { ok: true, saveKey: true, result } : { ok: false, saveKey: true, error: 'המפתח תקין ונשמר ✓ — אבל Gemini לא החזיר תשובה לדוגמה. נסה "בדיקת המפתח השמור" בעוד כמה דקות.' };
}

/**
 * תמלול הקלטה קצרה (עברית) — לכפתור Claude הצף בשלוש האפליקציות: הטלפון מקליט בשקט (בלי הצפצוף של הדפדפן) והשרת מתמלל.
 * נשלח רק האודיו; בלי מפתח — מחזיר null (ואז הכפתור משתמש בהכתבה של הדפדפן).
 */
// partial: the live text while still recording – the fast model only, no long fallback chain (and no quota burnt on retries)
export async function transcribeAudio(audio: string, mime: string, partial = false): Promise<string | null> {
  const key = await geminiKey();
  if (!key) return null;
  const body = {
    contents: [{ role: 'user', parts: [
      { text: 'Transcribe this Hebrew speech word for word. Fix obvious speech-to-text slips, add light punctuation. Return only the text, nothing else. If there is no speech, return nothing.' },
      { inline_data: { mime_type: (mime || 'audio/webm').split(';')[0], data: audio } },
    ] }],
    generationConfig: { temperature: 0 },
  };
  const models: { model: string; think: Think }[] = partial
    ? [{ model: 'gemini-flash-lite-latest', think: { thinkingLevel: 'minimal' } }]
    : [
      { model: 'gemini-flash-latest', think: { thinkingLevel: 'low' } },
      { model: 'gemini-flash-lite-latest', think: { thinkingLevel: 'minimal' } },
      { model: 'gemini-3.5-flash-lite', think: { thinkingLevel: 'minimal' } },
    ];
  let last = 'התמלול נכשל';
  for (const { model, think } of models) {
    // shares the model quota with the SMS analysis: the live text skips a model that's at its limit right now
    if (partial && (await freeIn(model).catch(() => 0)) > 0) throw new Error('עמוס רגע');
    let t: Think = think;
    for (let tries = 0; tries < 2; tries++) {
      try {
        await noteCall(model).catch(() => {});
        const r = await gfetch(model, key, t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body, partial ? 12_000 : 40_000);
        if (r.ok) {
          const j = await r.json();
          return (j?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || '').join('').trim();
        }
        const msg = (await r.text()).slice(0, 200);
        console.warn('[gemini:stt]', model, r.status, msg);
        last = `התמלול נכשל (${r.status})`;
        if (r.status === 400 && t && /think/i.test(msg)) { t = 'thinkingLevel' in t && t.thinkingLevel === 'minimal' ? { thinkingLevel: 'low' } : null; continue; }
        if (BUSY.includes(r.status) || r.status === 400) break;
        throw new Error(last);
      } catch (e) { last = e instanceof Error ? e.message : last; console.warn('[gemini:stt]', model, last); break; }
    }
  }
  throw new Error(last);
}

/**
 * קריאה כללית שמחזירה JSON (העוזר האישי של השלט הרחוק): הוראות + הקלטה או טקסט + מבנה התשובה.
 * ההוראות עצמן נמצאות באפליקציית השלט הרחוק. null = אין מפתח.
 */
export async function geminiJson(prompt: string, schema: object, audio = '', mime = ''): Promise<unknown | null> {
  const key = await geminiKey();
  if (!key) return null;
  const parts: object[] = [{ text: prompt }];
  if (audio) parts.push({ inline_data: { mime_type: (mime || 'audio/wav').split(';')[0], data: audio } });
  const body = { contents: [{ role: 'user', parts }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema } };
  const end = Date.now() + 38_000;
  let last = 'ההבנה נכשלה';
  for (const { model, think } of MODELS) {
    if ((await freeIn(model).catch(() => 0)) > 0) { last = 'עמוס רגע, אפשר לנסות שוב בעוד דקה'; continue; }
    let t: Think = think;
    for (let tries = 0; tries < 2; tries++) {
      const left = end - Date.now();
      if (left < 2000) throw new Error(last);
      try {
        await noteCall(model).catch(() => {});
        const r = await gfetch(model, key, t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body, Math.min(left, 15_000));
        if (r.ok) {
          const j = await r.json();
          return JSON.parse((j?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || '').join('') || '{}');
        }
        const msg = (await r.text()).slice(0, 200);
        console.warn('[gemini:assistant]', model, r.status, msg);
        last = `ההבנה נכשלה (${r.status})`;
        if (r.status === 400 && t && /think/i.test(msg)) { t = 'thinkingLevel' in t && t.thinkingLevel === 'minimal' ? { thinkingLevel: 'low' } : null; continue; }
        break;
      } catch (e) { last = 'ההבנה נכשלה'; console.warn('[gemini:assistant]', model, e instanceof Error ? e.message : e); break; }
    }
  }
  throw new Error(last);
}

/**
 * סימון נוכחים בקול: קטע הקלטה + רשימת שמות התלמידים בביקורת (ממוספרת, בלי ת"ז ובלי טלפון).
 * Gemini יודע מראש שכל שם שנאמר הוא של תלמיד מהרשימה, ומחזיר את המספרים שלהם.
 * null = אין מפתח / כל הדגמים עמוסים (המסך עובר לזיהוי של הדפדפן).
 */
export type VoiceAi = { text: string; names: { heard: string; raw?: string; i: number[]; sure: boolean; present: boolean }[] };
export async function voiceNames(audio: string, mime: string, roster: string[], notes: string[] = []): Promise<VoiceAi | null> {
  const key = await geminiKey();
  if (!key) return null;
  const list = roster.map((n, i) => `${i + 1}. ${n}`).join('\n');
  const prompt = `This is a recording of an attendance check in a yeshiva. The speaker reads out, in Hebrew, the names of students who are present (sometimes only a last name, sometimes "first last" or "last first", sometimes with fillers like "וגם", "ו", "יש", "נמצא").
Very often the speaker adds after a name that the student is here: "כהן פה", "לוי הוא פה", "פרידמן כאן", "גולדברג נמצא", "שפירא הגיע", "גם הוא פה". These words only confirm presence — they are NOT names, and such a student is present (present=true). Only an explicit negation ("לא פה", "לא נמצא", "לא הגיע", "אין את", "חסר") or a correction means present=false.
Almost every name the speaker says belongs to a student from this list (number. last name first name). Sometimes a name that is NOT on the list is said (a name of someone who is not on it): then return it with i as an EMPTY list — never force it onto a student whose name sounds different:
${list}

Return JSON:
- text: what was said, word for word, in Hebrew (use the list's spelling for the names).
- names: one entry for each student name said, in order:
  - heard: the words said for that name. ONE student per entry: when two names are said one after the other ("אוריה עזרא אברהם אמרני" = עזרא אוריה + אמרני אברהם), return TWO entries — never merge two students into one long name.
    The speaker often says the last name and then the first name ("ביתן גלעד"). If the last name was unclear but the first name was clear, keep both in ONE entry — do NOT return the first name alone as a separate entry and drop the unclear part: raw = all the sounds you heard for that student (e.g. "ביטרו גלעד"), i = the students it could be.
  - raw: how that name actually SOUNDED, written in Hebrew letters exactly as you heard it — do NOT correct it to the list spelling (this is used to double-check your match).
  - i: the list number(s). One number when it is clear who it is. Several numbers only when the speaker said something that fits several students equally (e.g. a last name shared by several students and no first name).
Students marked * in the list share their last name with another student. For them the FIRST name decides: listen carefully for it — it may come before or after the last name ("כהן משה", "משה כהן"), right after a quick run of names, or as a common short form or nickname (משה→מוישי/מושי, יצחק→איצי, דוד→דודי, אברהם→אבי, יעקב→יענקי, שמואל→שמוליק, ישראל→שרוליק, מנחם→מנדי, אליהו→אלי). If any first name (or its short form) was said, return ONLY the matching number, even if the speaker said it fast. Return several numbers only when truly no first name was said.${notes.length ? `\nSame first and last name — one has a middle name. Each of these is a separate student; when both are said, return both (they are NOT a repetition):\n${notes.join('\n')}` : ''}
  - sure: true only when what you heard clearly sounds like that list name (first and last name, as said); false when the audio was unclear, the sounds only partly fit, or it is a best guess. Never force a match: a wrong student marked present is much worse than asking.
  - present: true when the speaker says the student is here (the normal case). false when the speaker says the student is NOT here or corrects himself about him (e.g. "כהן לא פה", "לוי לא נמצא", "תמחק את פרידמן", "טעות, גולדברג לא", "בעצם בלי כהן").
The speaker often reads FAST, names running together with no pause between them ("כהן לוי פרידמן גולדברג"). Listen to the whole recording carefully and list EVERY name said, in order — do not skip a name because it was short, quick or partly swallowed; if a name was only partly heard, give your best guess with sure=false rather than leaving it out. The recording may start or end in the middle of a name; include it if it can be recognized.
If there is no speech, or no student name was said, return names as an empty list. Do not invent names that were not said.`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: (mime || 'audio/wav').split(';')[0], data: audio } }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          text: { type: 'STRING' },
          names: { type: 'ARRAY', items: { type: 'OBJECT', properties: { heard: { type: 'STRING' }, raw: { type: 'STRING' }, i: { type: 'ARRAY', items: { type: 'INTEGER' } }, sure: { type: 'BOOLEAN' }, present: { type: 'BOOLEAN' } }, required: ['heard', 'i', 'sure', 'present'] } },
        },
        required: ['text', 'names'],
      },
    },
  };
  const models: { model: string; think: Think; ms: number }[] = [
    { model: 'gemini-flash-latest', think: { thinkingLevel: 'low' }, ms: 15_000 },
    { model: 'gemini-flash-lite-latest', think: { thinkingLevel: 'minimal' }, ms: 12_000 },
    { model: 'gemini-2.5-flash', think: { thinkingBudget: 0 }, ms: 12_000 },
    { model: 'gemini-2.5-flash-lite', think: { thinkingBudget: 0 }, ms: 12_000 },
  ];
  for (const { model, think, ms } of models) {
    if ((await freeIn(model).catch(() => 0)) > 0) continue;
    let t: Think = think;
    for (let tries = 0; tries < 2; tries++) {
      try {
        await noteCall(model).catch(() => {});
        const r = await gfetch(model, key, t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body, ms);
        if (r.ok) {
          const j = await r.json();
          const out = JSON.parse(j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
          // raw נשמר (בדיקת הדמיון בשרת), וגם שם בלי מספר נשאר — "לא ברשימה" / הכרעה לפי צליל
          const names = (Array.isArray(out.names) ? out.names : []).map((x: { heard?: unknown; raw?: unknown; i?: unknown; sure?: unknown; present?: unknown }) => ({
            heard: String(x.heard || '').slice(0, 80),
            raw: x.raw ? String(x.raw).slice(0, 80) : undefined,
            i: (Array.isArray(x.i) ? x.i : []).map(Number).filter((n: number) => Number.isInteger(n) && n >= 1 && n <= roster.length),
            sure: x.sure !== false,
            present: x.present !== false,
          })).filter((x: { i: number[]; heard: string; raw?: string }) => x.i.length || (x.raw || x.heard).trim());
          return { text: String(out.text || '').trim().slice(0, 500), names };
        }
        const full = await r.text();
        const msg = full.slice(0, 200);
        console.warn('[gemini:voice]', model, r.status, msg);
        if (r.status === 429) {
          const d = full.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
          await blockFor(model, d ? Number(d[1]) * 1000 + 500 : 60_000).catch(() => {});
        } else if (r.status === 503) await blockFor(model, 10_000).catch(() => {});
        else if (r.status === 404) await blockFor(model, 3_600_000).catch(() => {});
        if (r.status === 400 && t && /think/i.test(msg)) { t = 'thinkingLevel' in t && t.thinkingLevel === 'minimal' ? { thinkingLevel: 'low' } : null; continue; }
        if (BUSY.includes(r.status) || r.status === 400) break;
        return null;
      } catch (e) { console.warn('[gemini:voice]', model, e instanceof Error ? e.message : e); break; }
    }
  }
  return null;
}
