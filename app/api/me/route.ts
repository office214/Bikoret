import { saveGoogleName } from '@/lib/auth';
import { body, handler, HttpError } from '@/lib/http';
export const dynamic = 'force-dynamic';
export const GET = handler(async (_req, user) => user);
/** שם מלא למי שנכנס עם Google (פעם אחת) */
export const POST = handler(async (req, user) => {
  if (!user.google) throw new HttpError(400, 'השם נקבע בכניסה');
  const b = await body<{ name?: string }>(req);
  try { await saveGoogleName(user.email, String(b.name || '')); } catch (e) { throw new HttpError(400, (e as Error).message); }
  return { ok: true };
});
