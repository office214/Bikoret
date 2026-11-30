import { getSetting, setSetting } from './secure';

/*
 * Gemini (Google AI Studio) — הבנת תשובות SMS של תלמידים בניסוח חופשי, וניסוח ההערה בגוף שלישי.
 * המפתח נשמר מוצפן בהגדרות (או במשתנה סביבה GEMINI_API_KEY). בלי מפתח — המערכת עובדת לפי הכללים הקבועים.
 * נשלח רק טקסט ההודעה, בלי שם ובלי מספר טלפון.
 */

const KEY = 'gemini_key';
const MODELS = ['gemini-flash-latest', 'gemini-2.5-flash'];

export async function geminiKey(): Promise<string> {
  return process.env.GEMINI_API_KEY || (await getSetting(KEY));
}
export async function saveGeminiKey(k: string, by: string) {
  await setSetting(KEY, k.trim(), by);
}

export type AiReply = { status: 'בישוב' | 'חסר' | null; note: string };

const PROMPT = `אתה עוזר למזכירות של ישיבה גבוהה. בזמן ביקורת נוכחות נשלח לתלמיד SMS שמבקש ממנו לענות היכן הוא:
1 = בישוב (נמצא ביישוב, אבל לא בבית המדרש), 2 = מחוץ לישוב.
לפניך התשובה שהתלמיד שלח. קבע:
- status: "בישוב" אם הוא נמצא ביישוב; "חסר" אם הוא מחוץ לישוב (בבית, בנסיעה, בעיר אחרת, בחתונה מחוץ לישוב וכו'); "לא ברור" בכל מקרה אחר — כולל אם הוא טוען שהיה בבית המדרש, אם הוא רק שואל שאלה, או אם אי אפשר לדעת.
- note: רק אם status הוא "חסר" והתלמיד כתב סיבה — נסח את הסיבה בעברית, קצר (עד 12 מילים), בגוף שלישי זכר על התלמיד, בלי שם ובלי המילים "מחוץ לישוב". לדוגמה: "אני בחתונה של אחי" ← "בחתונה של אחיו"; "נסעתי הביתה כי אבא שלי חולה" ← "נסע הביתה, אביו חולה". אם אין סיבה — מחרוזת ריקה.
אל תמציא פרטים שלא נכתבו.`;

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
  for (const model of MODELS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body), signal: AbortSignal.timeout(9000), cache: 'no-store',
      });
      if (r.status === 404) continue;                       // הדגם לא זמין — מנסים את הבא
      if (!r.ok) { console.warn('[gemini]', model, r.status, (await r.text()).slice(0, 200)); return null; }
      const j = await r.json();
      const out = JSON.parse(j?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
      const status = out.status === 'בישוב' || out.status === 'חסר' ? out.status : null;
      return { status, note: status === 'חסר' ? String(out.note || '').trim().slice(0, 120) : '' };
    } catch (e) { console.warn('[gemini]', model, e instanceof Error ? e.message : e); }
  }
  return null;
}

/** בדיקת מפתח מההגדרות: מחזיר את מה ש-Gemini הבין מתשובה לדוגמה, או הודעת שגיאה */
export async function testGemini(key: string): Promise<{ ok: boolean; result?: AiReply; error?: string }> {
  const k = key || (await geminiKey());
  if (!k) return { ok: false, error: 'לא הוגדר מפתח' };
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELS[0]}:generateContent`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k },
    body: JSON.stringify({ contents: [{ parts: [{ text: 'ok' }] }] }), signal: AbortSignal.timeout(9000),
  }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }) as unknown as Response);
  if (!r.ok) return { ok: false, error: r.status === 400 || r.status === 403 ? 'המפתח לא תקין' : `שגיאה ${r.status}` };
  const result = await aiReply('2 - אני בחתונה של אחי בבני ברק', k);
  return result ? { ok: true, result } : { ok: false, error: 'Gemini לא החזיר תשובה' };
}
