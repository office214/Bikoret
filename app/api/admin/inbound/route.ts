import { body, handler } from '@/lib/http';
import { audit } from '@/lib/db';
import { inboundKey, inboxStatus, rotateInboundKey } from '@/lib/inbound';

export const dynamic = 'force-dynamic';

const url = (req: Request, k: string) => `${new URL(req.url).origin}/api/inbound/sms?k=${k}`;

/** הכתובת לאפליקציית ההעברה (נוצרת בפעם הראשונה) וההודעות האחרונות שהתקבלו */
export const GET = handler(async (req, user) => ({ url: url(req, await inboundKey(true, user.email)), recent: await inboxStatus() }), { admin: true });

/** החלפת המפתח — הכתובת הקודמת מפסיקה לעבוד */
export const POST = handler(async (req, user) => {
  await body<object>(req).catch(() => ({}));
  const k = await rotateInboundKey(user.email);
  await audit(user.email, 'sms-inbound-rotate', {});
  return { url: url(req, k) };
}, { admin: true });
