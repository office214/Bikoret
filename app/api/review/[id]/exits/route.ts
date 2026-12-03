import { handler, HttpError } from '@/lib/http';
import { syncExits } from '@/lib/exitsSync';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** מי שרשום עכשיו בדף היציאות → "נרשם" בביקורת הפתוחה (נקרא בפתיחת הביקורת וכל דקה) */
export const POST = handler<Ctx>(async (_req, _user, { params }) => {
  const id = Number((await params).id);
  if (!id) throw new HttpError(400, 'חסרה ביקורת');
  return syncExits(id);
});
