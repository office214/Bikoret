import { body, handler, HttpError } from '@/lib/http';
import { audit } from '@/lib/db';
import { geminiKey, saveGeminiKey, testGemini } from '@/lib/ai';

export const dynamic = 'force-dynamic';

/** האם מוגדר מפתח Gemini (המפתח עצמו לא נשלח חזרה למסך) */
export const GET = handler(async () => ({ configured: !!(await geminiKey()), fromEnv: !!process.env.GEMINI_API_KEY }), { admin: true });

/** שמירת מפתח (נבדק קודם) או בדיקה של המפתח השמור */
export const POST = handler(async (req, user) => {
  const b = await body<{ key?: string }>(req);
  const key = String(b.key || '').trim();
  if (key && !/^[\w.\-]{20,300}$/.test(key)) throw new HttpError(400, 'המפתח לא נראה תקין');
  const t = await testGemini(key);
  // Google קיבל את המפתח — שומרים, גם אם הדגם עמוס כרגע
  if (key && t.saveKey) { await saveGeminiKey(key, user.email); await audit(user.email, 'gemini-key', {}); }
  if (!t.ok) throw new HttpError(t.saveKey ? 503 : 400, t.error || 'הבדיקה נכשלה');
  return { ok: true, result: t.result };
}, { admin: true });
