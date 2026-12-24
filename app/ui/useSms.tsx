'use client';

import { useEffect, useState } from 'react';
import { TestPill, api, errMsg, useDialogSub, useUi, Warn } from './kit';
import { SendDot, SmsGlyph, WaGlyph } from './replies';
import type { ReactNode } from 'react';

/** פותח את וואטסאפ עם ההודעה מוכנה — בוחרים את הקבוצה ולוחצים שלח */
export function openWhatsApp(text: string, phone?: string | null) {
  window.open(`https://wa.me/${(phone || '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

/**
 * הודעת פתיחת הביקורת לקבוצת הוואטסאפ. כשיש וואטסאפ ישיר וקבוצה נבחרה — נשלחת ישר מהמספר של מזכירות הגבוהה;
 * אחרת (או אם השליחה נכשלה) — נפתח WhatsApp עם ההודעה מוכנה, כמו קודם.
 */
export function GroupWa({ reviewId, text, close, className = 'btn sendb wa', label = 'הודעה לקבוצת הוואטסאפ' }: {
  reviewId?: number; text: string; close?: (v: unknown) => void; className?: string; label?: string;
}) {
  const { toast } = useUi();
  const [cfg, setCfg] = useState<{ direct: boolean; group: string | null; test?: string | null } | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'sent' | 'failed'>('');
  useEffect(() => {
    if (!reviewId) { setCfg({ direct: false, group: null }); return; }
    api<{ direct: boolean; group: string | null; test?: string | null }>(`/api/review/${reviewId}/wa`).then(setCfg).catch(() => setCfg({ direct: false, group: null }));
  }, [reviewId]);
  const direct = !!(cfg?.direct && cfg.group);
  const go = async () => {
    if (!direct) { openWhatsApp(text, cfg?.test); close?.(true); return; }   // מצב בדיקה: נפתח אל מספר הבדיקה
    setState('busy');
    try {
      await api(`/api/review/${reviewId}/wa`, { body: { kind: 'group' } });
      setState('sent'); toast(<WaWent>{cfg!.test ? `מצב בדיקה: נשלח רק למספר הבדיקה ${cfg!.test}` : `נשלח לקבוצה "${cfg!.group}"`}</WaWent>);
    } catch (e) {
      setState('failed');
      toast(`${errMsg(e)} — אפשר לשלוח ידנית`, { label: 'פתיחה ב-WhatsApp', run: () => openWhatsApp(text, cfg?.test) });
    }
  };
  return (
    <button type="button" className={className + (state === 'sent' ? ' ghost' : '')} style={close ? { marginTop: 14, width: '100%' } : undefined}
      disabled={!text || !cfg || state === 'busy' || state === 'sent'} aria-busy={state === 'busy'} onClick={go}>
      {state !== 'sent' && <SendDot k="wa" />}{state === 'busy' ? 'שולח…' : state === 'sent' ? (cfg?.test ? '✓ נשלח למספר הבדיקה' : '✓ נשלח לקבוצה') : label}
      {state !== 'busy' && state !== 'sent' && cfg?.test && <TestPill />}
      {state !== 'busy' && state !== 'sent' && direct && <span className="btn-sub">{cfg!.test ? `בדיקה: רק למספר הבדיקה` : cfg!.group}</span>}
    </button>
  );
}

import type { ReviewState } from './App';

/* ---------- בורר "לאן לשלוח" — כמו בשירותי המזכירות: עיגול סימון, אריח אייקון, שם ---------- */

/** אריח האייקון (26px) — וואטסאפ ירוק, SMS סגול */
type Mark = 'ok' | 'no' | 'wait' | null;
function Badge({ m }: { m: Mark }) {
  return m && m !== 'wait' ? <span className={'sd-badge ' + m}>{m === 'ok' ? '✓' : '✕'}</span> : null;
}
export function WayIcon({ k, mark = null }: { k: 'wa' | 'sms'; mark?: Mark }) {
  return (
    <span className={'ic ' + k} aria-hidden="true"><Badge m={mark} />
      {k === 'wa' ? <WaGlyph size={16} /> : (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" /><path d="M7 11h10" /><path d="M7 15h6" /><path d="M7 7h8" />
        </svg>
      )}
    </span>
  );
}
export function CheckRow({ on, disabled, onToggle, icon, label, sub }: { on: boolean; disabled?: boolean; onToggle: () => void; icon: React.ReactNode; label: string; sub?: string }) {
  // רק העיגול לחיץ ורק הוא מתמלא — השורה עצמה לא משתנה
  return (
    <div className={'check-row' + (disabled ? ' off' : '')}>
      <button type="button" className={'round' + (on ? ' on' : '')} role="checkbox" aria-checked={on} aria-label={sub ? `${label} ${sub}` : label} disabled={disabled} onClick={onToggle}>
        {on && <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
      </button>
      {icon}
      <span className="grow">{label}{sub && <span className="sub"> {sub}</span>}</span>
    </div>
  );
}

/* ---------- SMS ---------- */

/**
 * פתיחת ביקורת: כפתור שליחה אחד (כמו בשירותי המזכירות) — SMS לתלמידים ו/או הודעה לקבוצת הוואטסאפ.
 * שתי האפשרויות מסומנות; אפשר לבטל אחת. הבחירה נכתבת ל-pick, ו"שליחה" סוגרת את החלון.
 */
type Outcome = { sms: Mark; wa: Mark };
function StartSend({ reviewId, count, test, pick, onSend }: {
  reviewId: number; count: number; test: boolean; pick: { sms: boolean; wa: boolean; alert: boolean; direct: boolean; group: string | null }; onSend: () => Promise<Outcome>;
}) {
  const [cfg, setCfg] = useState<{ direct: boolean; group: string | null; alert?: { name: string } | null } | null>(null);
  const [sel, setSel] = useState({ sms: count > 0, wa: true, alert: true });
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  useEffect(() => {
    api<{ direct: boolean; group: string | null; alert?: { name: string } | null }>(`/api/review/${reviewId}/wa`).then(setCfg).catch(() => setCfg({ direct: false, group: null }));
  }, [reviewId]);
  useEffect(() => { Object.assign(pick, { sms: sel.sms, wa: sel.wa, alert: sel.alert && !!cfg?.alert }, { direct: !!(cfg?.direct && cfg.group), group: cfg?.group || null }); }, [sel, cfg, pick]);
  const toggle = (k: 'sms' | 'wa' | 'alert') => !busy && setSel((s) => ({ ...s, [k]: !s[k] }));
  const waDirect = !!(cfg?.direct && cfg.group);
  const go = async () => { setBusy(true); setOut(await onSend()); };
  return (
    <>
      {test && <p><Warn />מצב בדיקה: ה-SMS ייצא רק למספר הבדיקה, וגם הוואטסאפ.</p>}
      <div className={'checklist' + (busy && !out ? ' busy' : '')} role="group" aria-label="לאן לשלוח">
        <CheckRow on={sel.sms} disabled={!count || busy} onToggle={() => toggle('sms')} icon={<WayIcon k="sms" mark={sel.sms ? out?.sms ?? null : null} />}
          label={`סמס לכולם (${count})`} />
        <CheckRow on={sel.wa} disabled={busy} onToggle={() => toggle('wa')} icon={<WayIcon k="wa" mark={sel.wa ? out?.wa ?? null : null} />}
          label="וואטסאפ" sub={!cfg ? '…' : waDirect ? cfg.group! : 'לקבוצה'} />
        {cfg?.alert && <CheckRow on={sel.alert} disabled={busy} onToggle={() => toggle('alert')} icon={<WayIcon k="wa" />}
          label="עדכון למנהל הקבוצה" sub={cfg.alert.name || 'איפה הביקורת'} />}
      </div>
      <button type="button" className={'btn solid sendb send-go' + (busy && !out ? ' busy' : '')} disabled={!cfg || (!sel.sms && !sel.wa && !(sel.alert && cfg.alert)) || busy} aria-busy={busy && !out} onClick={go}>
        {!busy ? 'שליחה' : !out ? 'שולח…' : out.wa === 'wait' ? 'הוואטסאפ ממשיך ברקע' : 'נשלח'}
        {test && !busy && <TestPill />}
        <span className="send-dots">{sel.sms && <SendDot k="sms" />}{sel.wa && <SendDot k="wa" />}</span>
      </button>
    </>
  );
}

/** אישור: אייקון הוואטסאפ עם ✓ קטן — כמו בשירותי המזכירות */
export function WaWent({ children }: { children: ReactNode }) {
  return <span className="wa-went"><span className="sdot wa"><WaGlyph /><span className="sd-badge ok">✓</span></span>{children}</span>;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** "21:30" → היום ב-21:30 (ואם השעה כבר עברה — מחר) */
function atOf(t: string) {
  const [h, m] = t.split(':').map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d.getTime() < Date.now() - 30_000) d.setDate(d.getDate() + 1);
  return d;
}

/** "לא ענו": "שליחה" (העיקר), ומתחת "תזמון הודעה" — נפתח בתוך אותה חלונית, ואחורה חוזר */
function NoAnswerBody({ count, test, close, onNow }: { count: number; test: boolean; close: (v: unknown) => void; onNow: () => Promise<Mark> }) {
  const [t, setT] = useState(() => hhmm(new Date(Date.now() + 30 * 60_000)));
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Mark>(null);
  const [sched, setSched] = useState(false);
  const leave = useDialogSub(sched, () => setSched(false));
  const now = async () => { setBusy(true); setOut(await onNow()); };
  const ok = /^\d{2}:\d{2}$/.test(t);
  if (sched) return (
    <div className="sched-view">
      <button type="button" className="sched-back" onClick={leave}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        חזרה
      </button>
      <h3 className="sched-h">⏰ תזמון הודעה</h3>
      <p className="sub">בוחרים שעה — וההודעה תצא לבד (גם כשהאפליקציה סגורה), רק למי שעדיין &quot;לא ענה&quot; באותו רגע.</p>
      <div className="sched">
        <input id="sched-t" type="time" value={t} onChange={(e) => setT(e.target.value)} aria-label="שעת השליחה" />
        <button type="button" className="sched-plus" onClick={() => setT(hhmm(new Date((ok ? atOf(t).getTime() : Date.now()) + 30 * 60_000)))}>+ חצי שעה</button>
      </div>
      <button type="button" className="btn solid send-go sched-ok" disabled={!ok} onClick={() => close({ at: t })}>תזמון ל-{ok ? t : '…'}</button>
    </div>
  );
  return (
    <>
      {test
        ? <p><Warn />מצב בדיקה: תישלח הודעה לדוגמה <b>רק למספר הבדיקה</b> (במקום ל-{count} תלמידים).</p>
        : <p>יישלח ל-<b>{count}</b> תלמידים שמסומנים &quot;לא ענה&quot;, בעברית או באנגלית לפי המסד.</p>}
      <button type="button" className={'btn solid sendb send-go' + (busy && !out ? ' busy' : '')} disabled={busy} aria-busy={busy && !out} onClick={now}>
        {!busy ? 'שליחה' : !out ? 'שולח…' : out === 'wait' ? 'ממשיך ברקע…' : out === 'ok' ? 'נשלח' : 'לא נשלח'}
        {test && !busy && <TestPill />}
        <span className="send-dots"><span className="sdot sms" aria-hidden="true"><SmsGlyph /><Badge m={out} /></span></span>
      </button>
      <button type="button" className="btn ghost sched-open" disabled={busy} onClick={() => setSched(true)}>⏰ תזמון הודעה</button>
    </>
  );
}

/** "⏰ 21:30" ליד כפתור "לא ענו" — לחיצה מאפשרת לבטל */
export function ScheduledChip({ rv }: { rv: ReviewState }) {
  const { dialog, toast } = useUi();
  if (!rv.smsAt || !rv.review) return null;
  const t = hhmm(new Date(rv.smsAt));
  const id = rv.review.id;
  return (
    <button type="button" className="sched-chip" aria-label={`SMS ל"לא ענו" מתוזמן ל-${t}. לחיצה לביטול`} onClick={async () => {
      const ok = await dialog({ title: 'SMS מתוזמן', body: <p>ה-SMS ל&quot;לא ענו&quot; ייצא לבד בשעה <b>{t}</b>. לבטל?</p>, ok: 'ביטול התזמון', cancel: 'להשאיר' });
      if (!ok) return;
      try { await api(`/api/review/${id}/sms`, { method: 'DELETE' }); toast('התזמון בוטל'); rv.reload(); } catch (e) { toast(errMsg(e)); }
    }}>⏰ {t}</button>
  );
}

/** כמה יקבלו "לא ענו": מסומנים "לא ענה" שעוד לא שלחו שום תשובה */
export function toNoAnswer(rv: ReviewState) {
  let n = 0;
  rv.entries.forEach((e) => { if (e.status === 'לא ענה' && !rv.replied.has(e.id)) n++; });
  return n;
}

type SmsRes = { answered?: number; wa?: number; waAlready?: number; waNote?: string; target: number; sent: number; missing: string[]; errors: string[]; test?: { phone: string; messages: number }; groupText: string };

export function useSms(rv: ReviewState) {
  const { dialog, toast } = useUi();
  return async (kind: 'start' | 'noanswer', count: number, reviewId?: number, opts: { combined?: boolean } = {}) => {
    const id = reviewId ?? rv.review?.id;
    if (!id) return;
    const label = kind === 'start' ? 'סמס התחלה' : 'סמס לא ענו';

    // פתיחת ביקורת — חלון אחד עם SMS + וואטסאפ. אחרי "שליחה" החלון נשאר כמה רגעים והאייקונים "נושמים";
    // מה שהספיק — מקבל ✓. וואטסאפ שעוד לא יצא ממשיך ברקע, ואישור קופץ כשהוא יוצא.
    if (kind === 'start' && opts.combined) {
      const pick = { sms: count > 0, wa: true, alert: false, direct: false, group: null as string | null };
      let smsP: Promise<SmsRes> | null = null;
      let waP: Promise<true | Error> | null = null;
      let waNow: Mark = null;
      const go = await dialog({
        title: 'הודעת פתיחת ביקורת', ok: false, cancel: 'לא עכשיו',
        body: (close) => <StartSend reviewId={id} count={count} test={rv.smsTest} pick={pick} onSend={async () => {
          if (pick.wa) {
            if (pick.direct) waP = api(`/api/review/${id}/wa`, { body: { kind: 'group' } }).then(() => true as const, (e) => (e instanceof Error ? e : new Error(errMsg(e))));
            else openWhatsApp(rv.groupText);
          }
          if (pick.alert) api(`/api/review/${id}/wa`, { body: { kind: 'alert' } }).then(
            () => toast(<WaWent>{rv.smsTest ? 'העדכון למנהל הקבוצה נשלח למספר הבדיקה' : 'העדכון למנהל הקבוצה נשלח'}</WaWent>),
            (e) => toast(`העדכון למנהל הקבוצה לא נשלח: ${errMsg(e)}`));
          if (pick.sms) { smsP = rv.waitSaved().then(() => api<SmsRes>(`/api/review/${id}/sms`, { body: { kind, force: false } })); smsP.catch(() => {}); }
          const deadline = sleep(2800).then(() => 'wait' as const);
          const smsM: Promise<Mark> = smsP ? Promise.race([smsP.then(() => 'ok' as const, () => 'no' as const), deadline]) : Promise.resolve(null);
          const waM: Promise<Mark> = waP ? Promise.race([waP.then((v) => (v === true ? 'ok' as const : 'no' as const)), deadline]) : Promise.resolve(pick.wa ? 'ok' : null);
          const [sm, wm] = await Promise.all([smsM, waM, sleep(1300)]);
          waNow = wm;
          setTimeout(() => close(true), 800);     // רגע לראות את ה-✓
          return { sms: sm, wa: wm };
        }} />,
      });
      if (!go) return;
      const groupName = rv.smsTest ? 'מספר הבדיקה' : `הקבוצה "${pick.group}"`;
      if (waP) {
        (waP as Promise<true | Error>).then((v) => {
          if (v === true) { if (waNow !== 'ok' || !smsP) toast(<WaWent>הוואטסאפ ל{groupName} יצא</WaWent>); }
          else toast(`וואטסאפ: ${v.message} — אפשר לשלוח ידנית`, { label: 'פתיחה ב-WhatsApp', run: () => openWhatsApp(rv.groupText) });
        });
      }
      if (!smsP) return;
      return send(false, smsP, waNow === 'ok');
    }

    if (!count) { toast('אין תלמידים שמסומנים "לא ענה"'); return; }
    if (kind === 'noanswer') {
      // "שליחה עכשיו": החלון נשאר כמה רגעים והאייקון "נושם" עד שה-SMS יוצא, ואז ✓ — ואחר כך הדוח
      let smsP: Promise<SmsRes> | null = null;
      const choice = await dialog({ title: 'הודעה למי שלא ענה (וואטסאפ, ואם אין — SMS)', ok: false, cancel: 'ביטול', body: (close) => <NoAnswerBody count={count} test={rv.smsTest} close={close} onNow={async () => {
        const p = rv.waitSaved().then(() => api<SmsRes>(`/api/review/${id}/sms`, { body: { kind, force: false } }));
        smsP = p; p.catch(() => {});
        const [m] = await Promise.all([Promise.race([p.then(() => 'ok' as const, () => 'no' as const), sleep(2800).then(() => 'wait' as const)]), sleep(1300)]);
        setTimeout(() => close('now'), 800);
        return m;
      }} /> });
      const running = smsP as Promise<SmsRes> | null;
      if (running) return send(false, running);     // נשלח כבר (גם אם החלון נסגר באמצע) — מגיע לדוח
      if (!choice) return;
      if (typeof choice === 'object' && choice && 'at' in choice) {
        const t = String((choice as { at: string }).at);
        try {
          await api(`/api/review/${id}/sms`, { body: { kind, at: atOf(t).toISOString() } });
          toast(`⏰ ה-SMS ל"לא ענו" ייצא לבד ב-${t}`);
          rv.reload();
        } catch (e) { toast(errMsg(e)); }
        return;
      }
      return send(false);
    }
    const ok = await dialog({
      title: kind === 'start' ? 'לשלוח הודעת פתיחת ביקורת?' : 'לשלוח הודעה למי שלא ענה?',
      body: rv.smsTest
        ? <p><Warn />מצב בדיקה: תישלח הודעה לדוגמה <b>רק למספר הבדיקה</b> (במקום ל-{count} תלמידים).</p>
        : <p>יישלח ל-<b>{count}</b> תלמידים{kind === 'start' ? '' : <> שמסומנים &quot;לא ענה&quot;</>}, בעברית או באנגלית לפי המסד.</p>,
      ok: 'שלח', cancel: kind === 'start' ? 'לא עכשיו' : 'ביטול',
    });
    if (!ok) return;
    return send(false);

    async function send(force: boolean, running?: Promise<SmsRes>, waSent = false): Promise<void> {
      try {
        const r = await (running ?? rv.waitSaved().then(() => api<SmsRes>(`/api/review/${id}/sms`, { body: { kind, force } })));
        if (r.test) {
          await dialog({ title: 'בדיקת SMS', cancel: false, ok: 'סגור', body: (close) => (
            <>
              <p>נשלחו {r.test!.messages} הודעות לדוגמה ל-{r.test!.phone}.{r.errors.length ? ` שגיאה: ${r.errors.join(' | ')}` : ''}<br />לתלמידים לא נשלח דבר.</p>
              {kind === 'start' && !opts.combined && <GroupWa reviewId={id} text={r.groupText} close={close} label="שלח גם לקבוצת הוואטסאפ" />}
              {waSent && <p className="okline"><WaWent>ההודעה לקבוצת הוואטסאפ יצאה</WaWent></p>}
            </>
          ) });
          return;
        }
        await dialog({
          title: `דוח ${label}`, cancel: false, ok: 'סגור',
          body: (close) => (
            <>
              <div className="twrap"><table><tbody>
                {kind === 'noanswer' && <tr><td>נשלחו בוואטסאפ</td><td className="num">{r.wa ?? 0}</td></tr>}
                <tr><td>{kind === 'noanswer' ? 'נשלחו ב-SMS (אין וואטסאפ)' : 'נשלחו'}</td><td className="num">{r.sent}</td></tr>
                {!!r.waAlready && <tr><td>קיבלו כבר בוואטסאפ לאחרונה — לא נשלח שוב</td><td className="num">{r.waAlready}</td></tr>}
                <tr><td>ללא מספר נייד</td><td className="num">{r.missing.length}</td></tr>
                <tr><td>שגיאות</td><td className="num">{r.errors.length}</td></tr>
                {!!r.answered && <tr><td>ענו ומחכים לאישור שלך — לא נשלח להם</td><td className="num">{r.answered}</td></tr>}
              </tbody></table></div>
              {r.missing.length > 0 && <p className="sub">ללא מספר: {r.missing.join(' · ')}</p>}
              {r.errors.length > 0 && <p className="sub">{r.errors.join(' | ')}</p>}
              {!!r.waNote && <p className="sub">וואטסאפ הופסק ({r.waNote}) — השאר נשלחו ב-SMS.</p>}
              {kind === 'start' && !opts.combined && <GroupWa reviewId={id} text={r.groupText} close={close} label="שלח גם לקבוצת הוואטסאפ" />}
              {waSent && <p className="okline"><WaWent>ההודעה לקבוצת הוואטסאפ יצאה</WaWent></p>}
            </>
          ),
        });
      } catch (e) {
        const err = e as { status?: number };
        if (err.status === 409 && !force) {
          const again = await dialog({ title: 'נשלח כבר', body: <p>{errMsg(e)}. לשלוח שוב?</p>, ok: 'שלח שוב' });
          if (again) return send(true);
          return;
        }
        toast(errMsg(e));
      }
    }
  };
}

