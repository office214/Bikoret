'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errMsg, useUi } from './kit';
import { emergencyText, EMERGENCY_MAX } from '@/lib/emergencyText';

/** חלונית "ביקורת אמת נראית בישיבה…": שם הישיבה, תצוגה מקדימה של ההודעה, ושליחה לקבוצה */
function EmergencyBody({ close }: { close: (v: unknown) => void }) {
  const { toast } = useUi();
  const [place, setPlace] = useState('');
  const [word, setWord] = useState(true);
  const [info, setInfo] = useState<{ ready: boolean; group: string | null; test: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api<{ ready: boolean; group: string | null; test: boolean }>('/api/emergency').then(setInfo, () => setInfo({ ready: false, group: null, test: false })); }, []);
  const ok = place.trim().length >= 2 && !!info?.ready;
  const send = async () => {
    if (!ok || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ group: string; test: boolean }>('/api/emergency', { body: { place, withWord: word } });
      toast(r.test ? 'מצב בדיקה: ההודעה נשלחה למספר הבדיקה ✓' : `ההודעה נשלחה לקבוצה "${r.group}" ✓`, undefined, 3000);
      close(true);
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  return (
    <div className="emg">
      <p className="emg-to">
        {info === null ? 'בודק לאן תישלח ההודעה…' : info.ready ? <>תישלח לקבוצה: <b>{info.group}</b>{info.test && ' (מצב בדיקה — תגיע רק למספר הבדיקה)'}</> : <b className="emg-bad">אי אפשר לשלוח: עוד לא נבחרה קבוצת וואטסאפ (ניהול ← מסך ראש הישיבה)</b>}
      </p>
      <label className="emg-l" htmlFor="emg-place">באיזו ישיבה נראית הביקורת?</label>
      <input id="emg-place" className="emg-in" value={place} maxLength={EMERGENCY_MAX} onChange={(e) => setPlace(e.target.value)} placeholder="שם הישיבה" autoFocus autoComplete="off" />
      <button type="button" className="emg-word" onClick={() => setWord((w) => !w)}>{word ? 'בלי המילה "בישיבת"' : 'עם המילה "בישיבת"'}</button>
      <pre className="emg-pre">{emergencyText(place.trim() || '…', word)}</pre>
      {err && <p className="emg-bad" role="alert">{err}</p>}
      <button type="button" className="btn solid emg-send" onClick={send} disabled={!ok || busy} aria-busy={busy}>{busy ? 'שולח…' : 'שליחה לקבוצה'}</button>
    </div>
  );
}

/** כפתור המשולש בפינה השמאלית התחתונה של מסך הבית */
export function EmergencyFab() {
  const { dialog } = useUi();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.body), []);
  if (!el) return null;
  return createPortal(
    <button type="button" className="emg-fab" aria-label="שליחת הודעת חירום: ביקורת אמת נראית בישיבה אחרת" onClick={() => { void dialog({ title: 'הודעת חירום לישיבה', ok: false, cancel: 'ביטול', body: (close) => <EmergencyBody close={close} /> }); }}>
      <svg viewBox="0 0 48 44" width="34" height="31" aria-hidden="true">
        <path d="M24 4 L45 40 H3 Z" fill="#fff" stroke="#fff" strokeWidth="5" strokeLinejoin="round" />
        <path d="M24 4 L45 40 H3 Z" fill="#E1AD01" stroke="#E1AD01" strokeWidth="1" strokeLinejoin="round" />
        <rect x="22" y="15" width="4" height="13" rx="2" fill="#2A2208" /><circle cx="24" cy="33" r="2.4" fill="#2A2208" />
      </svg>
    </button>,
    el,
  );
}
