import { body, handler, HttpError } from '@/lib/http';
import { voiceData, voiceDone, voiceItem, voiceLog, voiceMark, voiceUndo, voiceAi, voiceAiReady, voiceUnmark, type VoiceName } from '@/lib/voice';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

/** סימון בקול: התמלול וכרטיסיות "לבדיקה" של הביקורת (משותפים לכל המבצעים) */
export const GET = handler<Ctx>(async (req, _user, { params }) =>
  new URL(req.url).searchParams.has('ai') ? voiceAiReady() : voiceData(Number((await params).id)));

export const POST = handler<Ctx>(async (req, user, { params }) => {
  const id = Number((await params).id);
  const b = await body<{ op: string; studentId?: string; sess?: number; text?: string; names?: VoiceName[]; heard?: string; ids?: string[]; why?: string; itemId?: number; logId?: number; idx?: number; audio?: string; mime?: string; dev?: string }>(req);
  switch (b.op) {
    case 'mark': return voiceMark(id, String(b.studentId || ''), user.email);
    case 'unmark': return voiceUnmark(id, String(b.studentId || ''), user.email);
    case 'undo': return voiceUndo(id, Number(b.logId), Number(b.idx), user.email);
    case 'log': return voiceLog(id, user, Number(b.sess) || Date.now(), String(b.text || ''), Array.isArray(b.names) ? b.names : [], String(b.dev || ''));
    case 'item': return voiceItem(id, user.name || user.email, String(b.heard || ''), Array.isArray(b.ids) ? b.ids : [], String(b.why || ''));
    case 'ai': return voiceAi(id, String(b.audio || ''), String(b.mime || ''));
    case 'done': return voiceDone(id, Number(b.itemId));
    default: throw new HttpError(400, 'פעולה לא מוכרת');
  }
});
