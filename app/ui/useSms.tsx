'use client';

import { useEffect, useState } from 'react';
import { api, errMsg, useUi, Warn } from './kit';
import { SendDot, WaGlyph } from './replies';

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
      setState('sent'); toast(cfg!.test ? `מצב בדיקה: נשלח ברקע רק למספר הבדיקה ${cfg!.test}` : `בדרך לקבוצה "${cfg!.group}" (נשלח ברקע)`);
    } catch (e) {
      setState('failed');
      toast(`${errMsg(e)} — אפשר לשלוח ידנית`, { label: 'פתיחה ב-WhatsApp', run: () => openWhatsApp(text, cfg?.test) });
    }
  };
  return (
    <button type="button" className={className + (state === 'sent' ? ' ghost' : '')} style={close ? { marginTop: 14, width: '100%' } : undefined}
      disabled={!text || !cfg || state === 'busy' || state === 'sent'} aria-busy={state === 'busy'} onClick={go}>
      {state !== 'sent' && <SendDot k="wa" />}{state === 'busy' ? 'שולח…' : state === 'sent' ? (cfg?.test ? '✓ נשלח למספר הבדיקה' : '✓ נשלח לקבוצה') : label}
      {state !== 'busy' && state !== 'sent' && direct && <span className="btn-sub">{cfg!.test ? `בדיקה: רק למספר הבדיקה` : cfg!.group}</span>}
    </button>
  );
}

import type { ReviewState } from './App';

/* ---------- בורר "לאן לשלוח" — כמו בשירותי המזכירות: עיגול סימון, אריח אייקון, שם ---------- */

/** אריח האייקון (26px) — וואטסאפ ירוק, SMS סגול */
function WayIcon({ k }: { k: 'wa' | 'sms' }) {
  return (
    <span className={'ic ' + k} aria-hidden="true">
      {k === 'wa' ? <WaGlyph size={16} /> : (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" /><path d="M7 11h10" /><path d="M7 15h6" /><path d="M7 7h8" />
        </svg>
      )}
    </span>
  );
}
function CheckRow({ on, disabled, onToggle, icon, label, sub }: { on: boolean; disabled?: boolean; onToggle: () => void; icon: React.ReactNode; label: string; sub?: string }) {
  return (
    <button type="button" className={'check-row' + (on ? ' on' : '')} aria-pressed={on} disabled={disabled} onClick={onToggle}>
      <span className="round">{on && <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}</span>
      {icon}
      <span className="grow">{label}{sub && <span className="sub"> {sub}</span>}</span>
    </button>
  );
}

/* ---------- SMS ---------- */

/**
 * פתיחת ביקורת: כפתור שליחה אחד (כמו בשירותי המזכירות) — SMS לתלמידים ו/או הודעה לקבוצת הוואטסאפ.
 * שתי האפשרויות מסומנות; אפשר לבטל אחת. הבחירה נכתבת ל-pick, ו"שליחה" סוגרת את החלון.
 */
function StartSend({ reviewId, count, test, pick, onSend }: {
  reviewId: number; count: number; test: boolean; pick: { sms: boolean; wa: boolean; direct: boolean; group: string | null }; onSend: () => void;
}) {
  const [cfg, setCfg] = useState<{ direct: boolean; group: string | null } | null>(null);
  const [sel, setSel] = useState({ sms: count > 0, wa: true });
  useEffect(() => {
    api<{ direct: boolean; group: string | null }>(`/api/review/${reviewId}/wa`).then(setCfg).catch(() => setCfg({ direct: false, group: null }));
  }, [reviewId]);
  useEffect(() => { Object.assign(pick, sel, { direct: !!(cfg?.direct && cfg.group), group: cfg?.group || null }); }, [sel, cfg, pick]);
  const toggle = (k: 'sms' | 'wa') => setSel((s) => ({ ...s, [k]: !s[k] }));
  const waDirect = !!(cfg?.direct && cfg.group);
  return (
    <>
      {test && <p><Warn />מצב בדיקה: ה-SMS ייצא רק למספר הבדיקה, וגם הוואטסאפ.</p>}
      <div className="checklist" role="group" aria-label="לאן לשלוח">
        <CheckRow on={sel.sms} disabled={!count} onToggle={() => toggle('sms')} icon={<WayIcon k="sms" />}
          label="SMS" sub={count ? `${count} שלא ענו` : 'אין מי שלא ענה'} />
        <CheckRow on={sel.wa} onToggle={() => toggle('wa')} icon={<WayIcon k="wa" />}
          label="וואטסאפ" sub={!cfg ? '…' : waDirect ? cfg.group! : 'לקבוצה'} />
      </div>
      <button type="button" className="btn solid sendb send-go" disabled={!cfg || (!sel.sms && !sel.wa)} onClick={onSend}>
        שליחה
        <span className="send-dots">{sel.sms && <SendDot k="sms" />}{sel.wa && <SendDot k="wa" />}</span>
      </button>
    </>
  );
}

export function useSms(rv: ReviewState) {
  const { dialog, toast } = useUi();
  return async (kind: 'start' | 'noanswer', count: number, reviewId?: number, opts: { combined?: boolean } = {}) => {
    const id = reviewId ?? rv.review?.id;
    if (!id) return;
    const label = kind === 'start' ? 'סמס התחלה' : 'סמס לא ענו';

    // פתיחת ביקורת — חלון אחד עם SMS + וואטסאפ
    let waSent = false;
    if (kind === 'start' && opts.combined) {
      const pick = { sms: count > 0, wa: true, direct: false, group: null as string | null };
      const go = await dialog({
        title: 'הודעת פתיחת ביקורת', ok: false, cancel: 'לא עכשיו',
        body: (close) => <StartSend reviewId={id} count={count} test={rv.smsTest} pick={pick} onSend={() => close(true)} />,
      });
      if (!go) return;
      if (pick.wa) {
        if (pick.direct) {
          try { await api(`/api/review/${id}/wa`, { body: { kind: 'group' } }); waSent = true; }
          catch (e) { toast(`וואטסאפ: ${errMsg(e)} — אפשר לשלוח ידנית`, { label: 'פתיחה ב-WhatsApp', run: () => openWhatsApp(rv.groupText) }); }
        } else openWhatsApp(rv.groupText);
      }
      if (!pick.sms) { if (waSent) toast(rv.smsTest ? 'מצב בדיקה: נשלח ברקע רק למספר הבדיקה' : `בדרך לקבוצה "${pick.group}" (נשלח ברקע)`); return; }
      return sendSms(false);
    }

    if (!count) { toast('אין תלמידים שמסומנים "לא ענה"'); return; }
    const ok = await dialog({
      title: kind === 'start' ? 'לשלוח הודעת פתיחת ביקורת?' : 'לשלוח הודעה למי שלא ענה?',
      body: rv.smsTest
        ? <p><Warn />מצב בדיקה: תישלח הודעה לדוגמה <b>רק למספר הבדיקה</b> (במקום ל-{count} תלמידים).</p>
        : <p>יישלח ל-<b>{count}</b> תלמידים שמסומנים &quot;לא ענה&quot;, בעברית או באנגלית לפי המסד.</p>,
      ok: 'שלח', cancel: kind === 'start' ? 'לא עכשיו' : 'ביטול',
    });
    if (!ok) return;
    return sendSms(false);

    async function sendSms(force: boolean): Promise<void> {
      return send(force);
    }
    async function send(force: boolean): Promise<void> {
      try {
        await rv.waitSaved();
        const r = await api<{ target: number; sent: number; missing: string[]; errors: string[]; test?: { phone: string; messages: number }; groupText: string }>(`/api/review/${id}/sms`, { body: { kind, force } });
        if (r.test) {
          await dialog({ title: 'בדיקת SMS', cancel: false, ok: 'סגור', body: (close) => (
            <>
              <p>נשלחו {r.test!.messages} הודעות לדוגמה ל-{r.test!.phone}.{r.errors.length ? ` שגיאה: ${r.errors.join(' | ')}` : ''}<br />לתלמידים לא נשלח דבר.</p>
              {kind === 'start' && !opts.combined && <GroupWa reviewId={id} text={r.groupText} close={close} label="שלח גם לקבוצת הוואטסאפ" />}
              {waSent && <p className="okline"><SendDot k="wa" /> ✓ ההודעה לקבוצת הוואטסאפ בדרך (נשלחת ברקע)</p>}
            </>
          ) });
          return;
        }
        await dialog({
          title: `דוח ${label}`, cancel: false, ok: 'סגור',
          body: (close) => (
            <>
              <div className="twrap"><table><tbody>
                <tr><td>נשלחו</td><td className="num">{r.sent}</td></tr>
                <tr><td>ללא מספר נייד</td><td className="num">{r.missing.length}</td></tr>
                <tr><td>שגיאות</td><td className="num">{r.errors.length}</td></tr>
              </tbody></table></div>
              {r.missing.length > 0 && <p className="sub">ללא מספר: {r.missing.join(' · ')}</p>}
              {r.errors.length > 0 && <p className="sub">{r.errors.join(' | ')}</p>}
              {kind === 'start' && !opts.combined && <GroupWa reviewId={id} text={r.groupText} close={close} label="שלח גם לקבוצת הוואטסאפ" />}
              {waSent && <p className="okline"><SendDot k="wa" /> ✓ ההודעה לקבוצת הוואטסאפ בדרך (נשלחת ברקע)</p>}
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

