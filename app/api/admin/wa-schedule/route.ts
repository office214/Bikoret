import { handler } from '@/lib/http';
import { pendingWaUpdates } from '@/lib/waUpdates';

export const dynamic = 'force-dynamic';

/** כל העדכונים בוואטסאפ שמחכים לשעתם */
export const GET = handler(async () => ({ pending: await pendingWaUpdates() }), { admin: true });
