import { handler, HttpError } from '@/lib/http';
import { analyzePending } from '@/lib/inbound';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

/** כפתור "נתח הודעות": כל התשובות בניסוח חופשי שממתינות — בקריאה אחת ל-Gemini */
export const POST = handler<Ctx>(async (_req, _user, { params }) => {
  const id = Number((await params).id);
  if (!id) throw new HttpError(400, 'חסרה ביקורת');
  return analyzePending(id);
});
