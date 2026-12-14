import { handler } from '@/lib/http';
import { roshToken } from '@/lib/reviews';

export const dynamic = 'force-dynamic';

/** לשונית "תוצאות" באפליקציה: אותו מסך של ראש הישיבה — המפתח שלו למי שמחובר */
export const GET = handler(async (_req, user) => ({ token: await roshToken(true, user.email) }));
