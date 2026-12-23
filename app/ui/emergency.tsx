'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, errMsg, TestPill, useUi } from './kit';
import { CheckRow, WayIcon } from './useSms';
import { SendDot } from './replies';
import { emergencyText, EMERGENCY_MAX } from '@/lib/emergencyText';

type Info = { wa: boolean; group: string | null; sms: number; test: boolean };
type Res = { wa: 'ok' | 'no' | null; sms: 'ok' | 'no' | null; errors: string[]; test: boolean };

/** המשולש של האפליקציה (אותו עיצוב כמו הסימון מ-SMS) */
function Tri({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d="M10.3 3.6a2 2 0 0 1 3.4 0l8.3 14.4A2 2 0 0 1 20.3 21H3.7A2 2 0 0 1 2 18L10.3 3.6Z" fill="#E1AD01" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M12 9v5.2" stroke="#111" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="12" cy="17.4" r="1.4" fill="#111" />
    </svg>
  );
}

/** חלונית "ביקורת אמת מתקיימת במקום אחר": המקום, תצוגה מקדימה, ובחירת ערוצים (עיגולי סימון) */
function EmergencyBody({ close }: { close: (v: unknown) => void }) {
  const { toast } = useUi();
  const [place, setPlace] = useState('');
  const [info, setInfo] = useState<Info | null>(null);
  const [sel, setSel] = useState({ sms: false, wa: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api<Info>('/api/emergency').then(setInfo, () => setInfo({ wa: false, group: null, sms: 0, test: false })); }, []);
  const waOk = !!info?.wa;
  const smsOk = !!info && info.sms > 0;
  const use = { wa: sel.wa && waOk, sms: sel.sms && smsOk };
  const ok = place.trim().length >= 2 && (use.wa || use.sms);
  const send = async () => {
    if (!ok || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api<Res>('/api/emergency', { body: { place, wa: use.wa, sms: use.sms } });
      if (r.errors.length) { setErr(r.errors.join(' · ')); setBusy(false); return; }
      toast(r.test ? 'מצב בדיקה: ההודעה נשלחה למספר הבדיקה ✓' : 'ההודעה נשלחה ✓', undefined, 3000);
      close(true);
    } catch (e) { setErr(errMsg(e)); setBusy(false); }
  };
  return (
    <div className="emg">
      <label className="emg-l" htmlFor="emg-place">איפה מתקיימת הביקורת?</label>
      <input id="emg-place" className="emg-in" value={place} maxLength={EMERGENCY_MAX} onChange={(e) => setPlace(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} placeholder="שם המקום, למשל: אור יהודה" autoFocus autoComplete="off" />
      <pre className="emg-pre">{emergencyText(place.trim() || '…')}</pre>
      <div className="checklist" role="group" aria-label="לאן לשלוח">
        <CheckRow on={sel.sms && smsOk} disabled={!smsOk || busy} onToggle={() => setSel((s) => ({ ...s, sms: !s.sms }))} icon={<WayIcon k="sms" />}
          label={`סמס לכל תלמידי 00 ו-02${info ? ` (${info.sms})` : ''}`} />
        <CheckRow on={sel.wa && waOk} disabled={!waOk || busy} onToggle={() => setSel((s) => ({ ...s, wa: !s.wa }))} icon={<WayIcon k="wa" />}
          label="וואטסאפ" sub={!info ? '…' : waOk ? info.group! : 'לא מוגדר'} />
      </div>
      {info?.test && <p className="emg-to">מצב בדיקה: הכול יגיע רק למספר הבדיקה.</p>}
      {err && <p className="emg-bad" role="alert">{err}</p>}
      <button type="button" className={'btn solid sendb send-go' + (busy ? ' busy' : '')} onClick={send} disabled={!ok || busy} aria-busy={busy}>
        {busy ? 'שולח…' : 'שליחה'}
        {info?.test && !busy && <TestPill />}
        <span className="send-dots">{use.sms && <SendDot k="sms" />}{use.wa && <SendDot k="wa" />}</span>
      </button>
    </div>
  );
}

/** כפתור המשולש בפינה השמאלית התחתונה של מסך הבית */
export function EmergencyFab({ inline = false }: { inline?: boolean }) {
  const { dialog } = useUi();
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.body), []);
  const btn = (
    <button type="button" className={inline ? 'fab fab-emg' : 'emg-fab'} aria-label="הודעת חירום: ביקורת אמת מתקיימת במקום אחר" onClick={() => { void dialog({ title: 'הודעת חירום', ok: false, cancel: 'ביטול', body: (close) => <EmergencyBody close={close} /> }); }}>
      <Tri size={inline ? 26 : 32} />
    </button>
  );
  // inline: בתוך עמודת הכפתורים הצפים של מסך הביצוע (מתחת למיקרופון); אחרת — צף בפינה של מסך הבית
  if (inline) return btn;
  return el ? createPortal(btn, el) : null;
}
