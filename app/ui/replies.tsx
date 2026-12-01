'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errMsg, useUi } from './kit';

/*
 * תשובות SMS שהגיעו בביקורת הפתוחה (דרך אפליקציית ההעברה בטלפון של המזכירות).
 * תשובה שזוהתה — התלמיד כבר סומן לבד; כאן רואים מה נקלט.
 * תשובה לא ברורה — מחכה כאן לבחירה בלחיצה אחת.
 */

type Reply = {
  id: number; at: string; phone: string; text: string; student_id: string | null; student: string | null;
  parsed: string | null; via?: string | null; note?: string | null; channel?: string; result: 'applied' | 'kept' | 'unclear' | 'unknown' | 'no_review' | 'multi'; prev_status: string | null; handled: boolean;
};

const hhmm = (at: string) => new Date(at).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
const local = (p: string) => { const d = p.replace(/\D/g, ''); return d.startsWith('972') ? '0' + d.slice(3) : d; };

export function RepliesBar({ reviewId }: { reviewId: number }) {
  const { toast } = useUi();
  const [list, setList] = useState<Reply[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(0);
  const load = useCallback(async () => {
    try { setList((await api<{ replies: Reply[] }>(`/api/review/${reviewId}/replies`)).replies); } catch {}
  }, [reviewId]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 8000);
    return () => clearInterval(t);
  }, [load]);

  const resolve = async (r: Reply, status: string | null) => {
    if (busy) return;
    setBusy(r.id);
    try { await api(`/api/review/${reviewId}/replies`, { body: { id: r.id, status } }); if (status) toast(`${r.student} סומן ${status}`); await load(); }
    catch (e) { toast(errMsg(e)); } finally { setBusy(0); }
  };

  // ממספר לא מוכר מוצג רק מה שנראה כמו תשובה לביקורת (שאר ההודעות — קודים, בנק וכו' — לא נשמרות בכלל)
  const waiting = list.filter((r) => !r.handled && (r.result === 'unclear' || r.result === 'multi' || (r.result === 'unknown' && !!r.text)));
  const applied = list.filter((r) => r.result === 'applied');
  const kept = list.filter((r) => r.result === 'kept');
  if (!waiting.length && !applied.length && !kept.length) return null;

  return (
    <div className="replies">
      {waiting.map((r) => (
        <div key={r.id} className="reply wait" aria-busy={busy === r.id}>
          <p className="reply-t">
            <SendDot k={r.channel === 'whatsapp' ? 'wa' : 'sms'} />
            <b>{r.result === 'unclear' ? r.student : r.result === 'multi' ? `אחד מ: ${r.student}` : `מספר לא מוכר ${local(r.phone)}`}</b>
            <span className="reply-at">{hhmm(r.at)}</span>
          </p>
          <p className="reply-text">&quot;{r.text || '(הודעה ריקה)'}&quot;</p>
          <div className="reply-a">
            {r.result === 'unclear' && ['בישוב', 'חסר', 'נוכח'].map((s) => (
              <button key={s} className="btn" disabled={!!busy} onClick={() => resolve(r, s)}>{s}</button>
            ))}
            <button className="btn ghost" disabled={!!busy} onClick={() => resolve(r, null)}>התעלם</button>
          </div>
        </div>
      ))}
      {(applied.length > 0 || kept.length > 0) && (
        <div className="reply done">
          <button className="reply-sum" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span className="sdot sms" aria-hidden="true"><SmsGlyph /></span>
            {applied.length > 0 && <span>✓ {applied.length} סומנו לבד מתשובות (SMS / וואטסאפ)</span>}
            {kept.length > 0 && <span className="sub"> · {kept.length} כבר היו מסומנים</span>}
            <span className="chev" aria-hidden="true">{open ? '▴' : '▾'}</span>
          </button>
          {open && (
            <ul className="reply-list">
              {[...applied, ...kept].sort((a, b) => b.at.localeCompare(a.at)).map((r) => (
                <li key={r.id}>
                  <span className="reply-at">{hhmm(r.at)}</span> {r.channel === 'whatsapp' ? <SendDot k="wa" /> : null} <b>{r.student}</b>: &quot;{r.text}&quot; →{' '}
                  {r.result === 'applied' ? <><b>{r.parsed}</b>{r.note && <span className="sub"> (הערה: {r.note})</span>}</> : <span className="sub">נשאר {r.prev_status}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- אייקונים קטנים לכפתורי השליחה (כמו באפליקציית שירותי המזכירות) ---------- */

export function SmsGlyph() {
  return <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" /><path d="M8 9.5h8M8 12.5h5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>;
}
export function WaGlyph() {
  return <svg viewBox="7 7 18 18" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M16 7.2a8.7 8.7 0 0 0-7.5 13.2L7.3 25l4.7-1.2A8.7 8.7 0 1 0 16 7.2Zm0 15.9a7.2 7.2 0 0 1-3.7-1l-.3-.2-2.8.7.8-2.7-.2-.3a7.2 7.2 0 1 1 6.2 3.5Zm4-5.4c-.2-.1-1.3-.6-1.5-.7-.2-.1-.3-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a5.9 5.9 0 0 1-2.9-2.6c-.2-.4.2-.3.6-1.1.1-.1 0-.3 0-.4l-.7-1.6c-.2-.4-.4-.4-.5-.4h-.4a.8.8 0 0 0-.6.3 2.5 2.5 0 0 0-.8 1.9 4.4 4.4 0 0 0 .9 2.3 10 10 0 0 0 3.8 3.4c1.4.6 2 .6 2.7.5.4-.1 1.3-.5 1.5-1s.2-1 .1-1.1c-.1-.1-.2-.2-.4-.3Z" /></svg>;
}
/** אריח מעוגל עם רקע בהיר (כמו בשורות הבחירה בשירותי המזכירות) — לבחירת ערוץ */
export function ChanIcon({ k }: { k: 'wa' | 'sms' }) {
  return <span className={'chic ' + k} aria-hidden="true">{k === 'wa' ? <WaGlyph /> : <SmsGlyph />}</span>;
}

/** עיגול צבעוני עם האייקון — ירוק לוואטסאפ, סגול ל-SMS (בתוך כפתור השליחה ובהודעות) */
export function SendDot({ k }: { k: 'wa' | 'sms' }) {
  return <span className={'sdot ' + k} aria-hidden="true">{k === 'wa' ? <WaGlyph /> : <SmsGlyph />}</span>;
}
