import { getSetting, setSetting } from './secure';

/*
 * Gemini (Google AI Studio) — הבנת תשובות SMS של תלמידים בניסוח חופשי, וניסוח ההערה בגוף שלישי.
 * המפתח נשמר מוצפן בהגדרות (או במשתנה סביבה GEMINI_API_KEY). בלי מפתח — המערכת עובדת לפי הכללים הקבועים.
 * נשלח רק טקסט ההודעה, בלי שם ובלי מספר טלפון.
 */

const KEY = 'gemini_key';
/**
 * לפי הסדר; אם דגם עמוס (503/429), לא קיים (404) או לא עונה בזמן — עוברים לבא.
 * "חשיבה" כבויה / מינימלית: לשאלה כזו היא לא נחוצה, ובלעדיה התשובה מגיעה תוך שנייה-שתיים
 * (עם חשיבה מלאה הדגם לפעמים לוקח יותר מ-9 שניות — ואז אפליקציית הטלפון מוותרת לפני שהשרת עונה).
 * דגמי 3 ומעלה: thinkingLevel; דגמי 2.5: thinkingBudget. הכינויים ‎-latest‏ — מנסים thinkingLevel, ואם נדחה — בלי.
 */
type Think = { thinkingLevel: string } | { thinkingBudget: number } | null;
const MODELS: { model: string; think: Think }[] = [
  { model: 'gemini-flash-latest', think: { thinkingLevel: 'low' } },   // הדגם הזה לא מקבל minimal
  { model: 'gemini-flash-lite-latest', think: { thinkingLevel: 'minimal' } },
  { model: 'gemini-2.5-flash', think: { thinkingBudget: 0 } },
  { model: 'gemini-2.5-flash-lite', think: { thinkingBudget: 0 } },
];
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

export type AiReply = { status: 'בישוב' | 'חסר' | null; note: string };

const PROMPT = `אתה עוזר למזכירות של ישיבה גבוהה שנמצאת בתוך יישוב קטן. המטרה: להבין מתשובה קצרה של תלמיד היכן הוא היה בזמן ביקורת הנוכחות.

## הרקע
- בזמן סדר לימוד המזכירות עוברת בבית המדרש ומסמנת מי נוכח. כל תלמיד שלא נראה בבית המדרש מקבל SMS: "היכן אתה? 1 = בישוב, 2 = מחוץ לישוב (אפשר לכתוב סיבה)".
- לפעמים ה-SMS נשלח באיחור ושואל היכן היה בזמן הביקורת — אז התשובה בלשון עבר, וזה אותו דבר.
- התשובה נקבעת לפי ה*מקום* שבו התלמיד היה, לא לפי האם הוא "צדק" או קיבל אישור. אין לך תפקיד לשפוט.
- התשובות מגיעות לראש הישיבה, לכן ההערה צריכה להיות עניינית ומכובדת.
- תלמיד יכול לשלוח כמה הודעות; כל הודעה נבחנת לבד, וההודעה האחרונה קובעת. אם בהודעה עצמה הוא מתקן את עצמו ("טעות, אני בחוץ") — הקובע הוא מה שכתב בסוף.

## הסטטוסים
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
- הוא כותב שהוא *נמצא* בבית המדרש עצמו או שהיה בו כל הזמן ("אני בבית מדרש", "הייתי בביהמ\"ד", "אני יושב פה ליד העמוד") — את זה המזכירות בודקת בעצמה.
- אין בהודעה שום מידע על מקום או על הגעה: שאלה ("מה?", "מי זה?", "למה שלחתם?"), "אוקיי", "קיבלתי", "תודה", אימוג'י בלבד, הודעה ריקה או מקוטעת.
- הודעה שסותרת את עצמה בלי תיקון ברור, או שנשלחה בבירור בטעות (הודעה שמיועדת למישהו אחר).
- הורה או חבר עונה במקום התלמיד — לפי התוכן כרגיל; "לא ברור" רק אם אין בה מקום.

## ההערה (note)
- רק כש-status הוא "חסר" והתלמיד כתב סיבה או מקום. אחרת — מחרוזת ריקה.
- עד 6 מילים, בגוף שלישי זכר, על התלמיד ("בחתונה של אחיו", "במילואים", "יצא באישור המשגיח").
- רק העובדה: בלי שם, בלי המילים "מחוץ לישוב", בלי "סליחה", רגשות, הסברים, בדיחות, סלנג או לשון לא ראויה.
- פרטים רגישים — בכלליות בלבד: רפואי ← "סיבה רפואית"; משפחתי אישי ← "עניין משפחתי"; פרטים אינטימיים או אישיים מדי — לא לכתוב, רק "עניין אישי".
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
"הלכתי לרופא שיניים כואב לי נורא" ← חסר, note: "סיבה רפואית"
"יצאתי באישור של המשגיח לסידורים" ← חסר, note: "יצא באישור המשגיח"
"במילואים" ← חסר, note: "במילואים"
"וואי בסוף יש לי יציאת חירום ולא אוכל להגיע" ← חסר, note: "יציאת חירום"
"לא אספיק להגיע, סליחה" ← חסר, note: ""
"הייתי בדרך אבל הטרמפ נתקע, לא אגיע" ← חסר, note: "נתקע בדרך"
"אני בישוב. טעות, אני בירושלים" ← חסר, note: "בירושלים"
"אני בבית המדרש" ← לא ברור
"הייתי בביהמ״ד כל הזמן" ← לא ברור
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
        properties: { status: { type: 'STRING', enum: ['בישוב', 'חסר', 'לא ברור'] }, note: { type: 'STRING' } },
        required: ['status', 'note'],
      },
    },
  };
  const end = Date.now() + BUDGET_MS;
  const withThink = (t: Think) => (t ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: t } } : body);
  for (const { model, think } of MODELS) {
    let t: Think = think;
    for (let tries = 0; tries < 2; tries++) {
      const left = end - Date.now();
      if (left < 1500) return null;                         // נגמר הזמן — ממשיכים בלי Gemini (לפי הכללים / לאישור המזכירות)
      try {
        const r = await gfetch(model, key, withThink(t), Math.min(left, PER_MODEL_MS));
        if (r.ok) {
          const j = await r.json();
          const out = JSON.parse(j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
          const status = out.status === 'בישוב' || out.status === 'חסר' ? out.status : null;
          console.info('[gemini] ok', model, `${Date.now() - (end - BUDGET_MS)}ms`, status ?? 'לא ברור');
          return { status, note: status === 'חסר' ? String(out.note || '').trim().slice(0, 60) : '' };
        }
        const msg = (await r.text()).slice(0, 200);
        console.warn('[gemini]', model, r.status, msg);
        // הדגם לא מכיר את הגדרת החשיבה — אותו דגם שוב, בלי ההגדרה
        if (r.status === 400 && t && /think/i.test(msg)) { t = 'thinkingLevel' in t && t.thinkingLevel === 'minimal' ? { thinkingLevel: 'low' } : null; continue; }
        if (BUSY.includes(r.status) || r.status === 400) break;   // עמוס / לא זמין — הדגם הבא
        return null;                                               // מפתח לא תקין וכו' — אין טעם לנסות עוד
      } catch (e) { console.warn('[gemini]', model, e instanceof Error ? e.message : e); break; }
    }
  }
  return null;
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
