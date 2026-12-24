'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errMsg, StatusTag, useUi } from './kit';

/*
 * תשובות SMS שהגיעו בביקורת הפתוחה (דרך אפליקציית ההעברה בטלפון של המזכירות).
 * תשובה שזוהתה — התלמיד כבר סומן לבד; כאן רואים מה נקלט.
 * תשובה לא ברורה — מחכה כאן לבחירה בלחיצה אחת.
 */

type Reply = {
  id: number; at: string; phone: string; text: string; student_id: string | null; student: string | null;
  parsed: string | null; via?: string | null; note?: string | null; channel?: string; result: 'applied' | 'kept' | 'unclear' | 'unknown' | 'no_review' | 'multi'; prev_status: string | null; handled: boolean; ai_wait?: boolean;
};

const hhmm = (at: string) => new Date(at).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
const local = (p: string) => { const d = p.replace(/\D/g, ''); return d.startsWith('972') ? '0' + d.slice(3) : d; };

export type RepliesState = ReturnType<typeof useReplies>;

/** התשובות של הביקורת הפתוחה — משותף לכפתור בתחתית, לחלונית, לסיכום ולאייקון בשורת התלמיד */
export function useReplies(reviewId: number | undefined) {
  const { toast } = useUi();
  const [list, setList] = useState<Reply[]>([]);
  const [busy, setBusy] = useState(0);
  const [bridge, setBridge] = useState<string | null | undefined>(undefined);
  const load = useCallback(async () => {
    if (!reviewId) { setList([]); return; }
    try {
      const r = await api<{ replies: Reply[]; bridge?: string | null }>(`/api/review/${reviewId}/replies`);
      setList(r.replies); setBridge(r.bridge ?? null);
    } catch {}
  }, [reviewId]);
  useEffect(() => {
    load();
    if (!reviewId) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, 8000);
    return () => clearInterval(t);
  }, [load, reviewId]);
  const resolve = async (r: Reply, status: string | null) => {
    if (!reviewId) return;
    setBusy(r.id);
    // הכרטיסייה נעלמת מיד; אם השמירה נכשלה — היא חוזרת
    setList((l) => l.map((x) => (x.id === r.id ? { ...x, handled: true } : x)));
    try {
      await api(`/api/review/${reviewId}/replies`, { body: { id: r.id, status } });
      if (status) toast(`${r.student} סומן ${status}`);
    } catch (e) {
      setList((l) => l.map((x) => (x.id === r.id ? { ...x, handled: false } : x)));
      toast(errMsg(e));
    } finally { setBusy(0); load(); }
  };
  // ממספר לא מוכר מוצג רק מה שנראה כמו תשובה לביקורת (שאר ההודעות — קודים, בנק וכו' — לא נשמרות בכלל)
  const waiting = list.filter((r) => !r.handled && (r.result === 'unclear' || r.result === 'multi' || (r.result === 'unknown' && !!r.text)));
  const applied = list.filter((r) => r.result === 'applied');
  const kept = list.filter((r) => r.result === 'kept');
  // תלמידים שיש להם תשובה לא ברורה שמחכה — אייקון SMS בשורה שלהם
  const waitIds = new Set(waiting.filter((r) => r.result === 'unclear' && r.student_id).map((r) => r.student_id as string));
  // הודעות בניסוח חופשי שעוד לא נותחו — נשלחות ל-Gemini יחד, בלחיצה אחת (קריאה אחת לכולן)
  const pending = waiting.filter((r) => r.result === 'unclear' && r.ai_wait);
  const [analyzing, setAnalyzing] = useState(false);
  const analyze = async () => {
    if (!reviewId || analyzing) return;
    setAnalyzing(true);
    try {
      type Res = { ok?: true; error?: string; retryIn?: number; total?: number; applied: number; unclear: number; conflict: number };
      const r = await api<Res>(`/api/review/${reviewId}/analyze`, { body: {} });
      if (r.error) toast(r.error + (r.retryIn ? ` — נסה שוב בעוד ${Math.ceil(r.retryIn / 1000)} שניות` : /עמוס/.test(r.error) ? ' — נסה שוב בעוד דקה, או סמן ידנית' : ''));
      else {
        const manual = r.unclear + r.conflict;
        toast(`נותחו ${r.total} הודעות: ${r.applied} סומנו${manual ? `, ${manual} לאישור ידני` : ''}`);
      }
    } catch (e) { toast(errMsg(e)); }
    finally { setAnalyzing(false); load(); }
  };
  return { list, waiting, applied, kept, waitIds, busy, resolve, load, pending, analyzing, analyze, bridge };
}

/**
 * טלפון הקליטה שותק (לא דיווח יותר מ-12 דקות) — ייתכן שאנדרואיד הרדים את אפליקציית ההעברה ותשובות לא נקלטות.
 * מגרסה 1.4 הטלפון מדווח כל 5 דקות; לפני כן — רק כשמגיעה הודעה.
 */
export function BridgeWarn({ rp }: { rp: RepliesState }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  if (rp.bridge === undefined) return null;
  const at = rp.bridge ? new Date(rp.bridge).getTime() : 0;
  if (at && now - at < 12 * 60_000) return null;
  return (
    <div className="bridge-warn" role="status">
      <b>⚠ טלפון הקליטה לא מדווח{at ? ` מאז ${hhmm(rp.bridge!)}` : ''}</b>
      <span>ייתכן שתשובות SMS לא נקלטות. פתח בטלפון של המזכירות את &quot;ביקורת – קליטת SMS&quot; (גרסה 1.4 ומעלה שומרת על עצמה ערה). אחר כך אפשר להשלים בקריאה רטרואקטיבית.</span>
    </div>
  );
}

/** סיכום קטן למעלה: מי סומן לבד מתשובות */
const RS_ORDER = ['נוכח', 'בישוב', 'חסר', 'לא ענה', 'נרשם'];

export function RepliesBar({ rp, statusOf }: { rp: RepliesState; statusOf: (studentId: string) => string | undefined }) {
  const [open, setOpen] = useState(false);
  const [only, setOnly] = useState<string | null>(null);   // סינון לפי הסטטוס הנוכחי
  const { applied, kept } = rp;
  if (!applied.length && !kept.length) return null;
  // לפי תלמיד: כל ההודעות שלו יחד, מהראשונה לאחרונה — רואים את ההיסטוריה (למשל "בדרך" ואחר כך "לא אגיע")
  const by = new Map<string, Reply[]>();
  for (const r of [...applied, ...kept].sort((a, b) => a.at.localeCompare(b.at))) {
    const k = r.student_id || r.student || r.phone;
    by.set(k, [...(by.get(k) || []), r]);
  }
  const groups = [...by.entries()].map(([key, items]) => ({ key, items, name: items[items.length - 1].student || local(items[0].phone) }))
    .sort((a, b) => b.items[b.items.length - 1].at.localeCompare(a.items[a.items.length - 1].at))
    .map((g) => { const last = g.items[g.items.length - 1]; return { ...g, now: (g.items[0].student_id && statusOf(g.items[0].student_id)) || last.parsed || last.prev_status || '' }; });
  // כמה בכל סטטוס (לפי מה שמסומן עכשיו)
  const per = new Map<string, number>();
  groups.forEach((g) => { if (g.now) per.set(g.now, (per.get(g.now) || 0) + 1); });
  const kinds = [...per.keys()].sort((a, b) => (RS_ORDER.indexOf(a) + 1 || 99) - (RS_ORDER.indexOf(b) + 1 || 99));
  const sel = only && per.has(only) ? only : null;
  const shownGroups = sel ? groups.filter((g) => g.now === sel) : groups;
  return (
    <div className="replies">
      <div className="reply done">
        <button className="reply-sum" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="sdot sms rs-ic" aria-hidden="true"><SmsGlyph /></span>
          <b className="rs-title">סומנו לבד</b>
          <span className="rs-n">{groups.length} {groups.length === 1 ? 'תלמיד' : 'תלמידים'}</span>
          <svg className="chev" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style={{ transform: open ? 'rotate(180deg)' : undefined }}><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        {open && kinds.length > 1 && (
          <div className="rs-filter" role="group" aria-label="סינון לפי סטטוס">
            <button type="button" aria-pressed={!sel} onClick={() => setOnly(null)}><b>{groups.length}</b>הכל</button>
            {kinds.map((k) => (
              <button type="button" key={k} aria-pressed={sel === k} onClick={() => setOnly(sel === k ? null : k)}><b>{per.get(k)}</b>{k}</button>
            ))}
          </div>
        )}
        {open && (
          <ul className="sms-cards">
            {shownGroups.map((g) => {
              const last = g.items[g.items.length - 1];
              const now = g.now;
              return (
                <li key={g.key} className="sms-card">
                  <div className="sc-top">
                    <b className="sc-name">{g.name}{now ? <span className="sc-now"> • {now}</span> : null}</b>
                  </div>
                  <ol className="sc-msgs">
                    {g.items.map((r) => (
                      <li key={r.id} className={'sc-msg' + (r.result === 'applied' ? '' : ' kept')}>
                        <span className="sc-bubble">{r.text || '(הודעה ריקה)'}</span>
                        <span className="sc-res">
                          {r.result === 'applied' ? <><b>{r.parsed}</b>{r.note ? <span className="muted"> · {r.note}</span> : null}</> : <span className="muted">{r.parsed && r.parsed !== r.prev_status ? <>זוהה {r.parsed} · </> : null}{r.prev_status ? `לא שונה (היה ${r.prev_status})` : 'הוחלפה בהודעה מאוחרת יותר'}</span>}
                          <span className="sc-at">{hhmm(r.at)}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  <div className="sc-bottom">
                    <span className="sc-ch"><SendDot k={last.channel === 'whatsapp' ? 'wa' : 'sms'} />{last.channel === 'whatsapp' ? 'וואטסאפ' : 'SMS'}{g.items.length > 1 ? ` · ${g.items.length} הודעות` : ''}</span>
                    <span className="muted">{g.items.length > 1 ? 'אחרונה ' : ''}{hhmm(last.at)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** מתחת לתלמיד האחרון: "N תשובות ממתינות לאישור" */
export function RepliesButton({ rp, onOpen }: { rp: RepliesState; onOpen: () => void }) {
  const n = rp.waiting.length;
  if (!n) return null;
  return (
    <div className="rep-end-wrap">
      <button id="rep-end" className="rep-end" onClick={onOpen}>
        <SendDot k="sms" />
        <span><b>{n}</b> {n === 1 ? 'תשובה ממתינה' : 'תשובות ממתינות'} לאישור</span>
      </button>
      <AnalyzeButton rp={rp} />
    </div>
  );
}

/** "נתח N הודעות": שולח את כל ההודעות שעוד לא נותחו ל-Gemini בקריאה אחת */
export function AnalyzeButton({ rp }: { rp: RepliesState }) {
  const n = rp.pending.length;
  if (!n) return null;
  return (
    <button className="btn rep-analyze" onClick={rp.analyze} disabled={rp.analyzing} aria-busy={rp.analyzing}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z M19 15l.9 2.1 2.1.9-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor" /></svg>
      {rp.analyzing ? 'מנתח…' : `נתח ${n === 1 ? 'הודעה אחת' : `${n} הודעות`}`}
    </button>
  );
}

/** כמו בוואטסאפ: כשהכפתור שבסוף הרשימה לא נראה — עיגול קטן בפינה (SMS + מספר + חץ למטה) שגולל אליו */
export function RepliesJump({ rp }: { rp: RepliesState }) {
  const n = rp.waiting.length;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!n) return;
    const el = document.getElementById('rep-end');
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setHidden(e.isIntersecting), { rootMargin: '0px 0px -70px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [n]);
  if (!n) return null;
  // נשאר ב-DOM גם כשמוסתר: פס האותיות שומר את אותו מקום ולא קופץ בזמן הגלילה
  return (
    <button className={'rep-jump' + (hidden ? ' off' : '')} aria-hidden={hidden || undefined} tabIndex={hidden ? -1 : undefined} onClick={() => document.getElementById('rep-end')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
      aria-label={`${n} תשובות ממתינות לאישור — מעבר לסוף הרשימה`}>
      <SmsGlyph />
      <span className="rep-jump-n">{n}</span>
      <svg className="rep-jump-arrow" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  );
}

/** החלונית: כל הכרטיסיות אחת אחרי השנייה; כרטיסייה שטופלה נעלמת, וכשנגמרות — החלונית נסגרת */
export function RepliesSheet({ rp, cols, focus, onClose, extra, extraCount = 0, after, statusOf }: {
  rp: RepliesState; cols: readonly string[]; focus?: string; onClose: () => void; statusOf?: (studentId: string) => string | undefined;
  extra?: React.ReactNode; extraCount?: number; after?: React.ReactNode;   // כרטיסיות מהמיקרופון; ומתחת — "סומנו לבד" והתמלול
}) {
  const { waiting, resolve } = rp;
  // כמו בשורת התלמיד: הריבוע שנבחר נצבע מיד, ואחרי רגע הכרטיסייה מחליקה הצידה ונסגרת
  const [picked, setPicked] = useState<Record<number, string | null>>({});
  const [leaving, setLeaving] = useState<Record<number, true>>({});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const pick = (r: (typeof waiting)[number], s: string | null, card: HTMLElement | null) => {
    if (r.id in picked) return;
    setPicked((p) => ({ ...p, [r.id]: s }));
    timers.current.push(setTimeout(() => {
      if (card) card.style.setProperty('--h', `${card.offsetHeight}px`);
      setLeaving((l) => ({ ...l, [r.id]: true }));
    }, s ? 380 : 120));
    timers.current.push(setTimeout(() => {
      resolve(r, s);
      setPicked((p) => { const n = { ...p }; delete n[r.id]; return n; });
      setLeaving((l) => { const n = { ...l }; delete n[r.id]; return n; });
    }, (s ? 380 : 120) + 300));
  };
  // אותם כפתורים, באותו סדר ובאותה צורה כמו בשורת התלמיד ("לא ענה" — זה בדיוק המצב שממנו יוצאים)
  const opts = cols.filter((s) => s !== 'לא ענה');
  const real = !cols.includes('לא ענה');
  // כשכל הכרטיסיות טופלו — החלונית נסגרת (אם אין בה עוד מה לראות)
  const total = waiting.length + extraCount;
  const [seen] = useState(() => total);
  useEffect(() => { if (seen && !total && !after) onClose(); }, [total, seen, after, onClose]);
  useEffect(() => {
    if (!focus) return;
    requestAnimationFrame(() => document.querySelector(`.rep-sheet [data-sid="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' }));
  }, [focus]);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);
  return (
    <div className="rep-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="rep-sheet" role="dialog" aria-modal="true" aria-label="לבדיקה">
        <header className="rep-h">
          <h2>{total ? `${total} לבדיקה` : 'אין מה לבדוק'}</h2>
          <AnalyzeButton rp={rp} />
          <button className="ibtn" onClick={onClose} aria-label="סגירה">✕</button>
        </header>
        <div className="rep-cards">
          {waiting.map((r) => {
            // המצב של התלמיד *עכשיו* (גם אם סומן ידנית אחרי שההודעה הגיעה) — לא מה שהיה ברגע שההודעה נקלטה
            const now = (r.student_id && statusOf?.(r.student_id)) || r.prev_status || undefined;
            const marked = !!now && now !== 'לא ענה';
            return (
            <div key={r.id} data-sid={r.student_id || ''} aria-busy={r.id in picked}
              className={'reply wait' + (focus && r.student_id === focus ? ' focus' : '') + (leaving[r.id] ? ' leaving' : '')}>
              <p className="reply-t">
                <SendDot k={r.channel === 'whatsapp' ? 'wa' : 'sms'} />
                <b>{r.result === 'unclear' ? r.student : r.result === 'multi' ? `אחד מ: ${r.student}` : 'מספר לא מוכר'}</b>
                {r.result === 'unknown' && <span className="reply-num" dir="ltr">{r.phone.startsWith('שם:') ? r.phone : (local(r.phone) || r.phone || 'ללא מספר')}</span>}
                <span className="reply-at">{hhmm(r.at)}</span>
              </p>
              <p className="reply-text">&quot;{r.text || '(הודעה ריקה)'}&quot;</p>
              {r.result === 'unclear' && r.parsed && marked && r.parsed !== now ? (
                <p className="reply-conf">זוהה: <b>{r.parsed}</b>{r.note ? ` · ${r.note}` : ''} — אבל כרגע מסומן ידנית <StatusTag s={now!} />. לאשר?</p>
              ) : r.result === 'unclear' && marked ? (
                <p className="reply-conf">כבר מסומן ידנית: <StatusTag s={now!} /></p>
              ) : null}
              {r.ai_wait && <p className="reply-ai"><span className="reply-ai-dot" aria-hidden="true" />ממתינה לניתוח — &quot;נתח הודעות&quot; או סימון ידני</p>}
              <div className="reply-a rep-a">
                <button className="btn ghost rep-skip" onClick={(ev) => pick(r, null, ev.currentTarget.closest('.reply'))}>התעלם</button>
                {r.result === 'unclear' && (
                  <div className="seg" role="group" aria-label={`סימון ${r.student}`}>
                    {opts.map((s) => (
                      <button key={s} role="radio" aria-checked={r.id in picked ? picked[r.id] === s : now === s}
                        className={[real && s === 'חסר' ? 'na' : '', r.id in picked && picked[r.id] === s ? 'picked' : ''].filter(Boolean).join(' ') || undefined}
                        onClick={(ev) => pick(r, s, ev.currentTarget.closest('.reply'))}>{s}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            );
          })}
          {extra}
          {!total && <p className="rep-none">כל ההודעות והשמות טופלו ✓</p>}
          {after}
        </div>
      </section>
    </div>
  );
}

/* ---------- אייקונים קטנים לכפתורי השליחה (כמו באפליקציית שירותי המזכירות) ---------- */

export function SmsGlyph({ size = 13 }: { size?: number }) {
  // הגרסה העדינה (כמו בבורר "לאן לשלוח" ובשירותי המזכירות)
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" /><path d="M7 11h10" /><path d="M7 15h6" /><path d="M7 7h8" />
    </svg>
  );
}
export function WaGlyph({ size = 13 }: { size?: number }) {
  return <svg viewBox="7 7 18 18" width={size} height={size} aria-hidden="true"><path fill="currentColor" d="M16 7.2a8.7 8.7 0 0 0-7.5 13.2L7.3 25l4.7-1.2A8.7 8.7 0 1 0 16 7.2Zm0 15.9a7.2 7.2 0 0 1-3.7-1l-.3-.2-2.8.7.8-2.7-.2-.3a7.2 7.2 0 1 1 6.2 3.5Zm4-5.4c-.2-.1-1.3-.6-1.5-.7-.2-.1-.3-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1a5.9 5.9 0 0 1-2.9-2.6c-.2-.4.2-.3.6-1.1.1-.1 0-.3 0-.4l-.7-1.6c-.2-.4-.4-.4-.5-.4h-.4a.8.8 0 0 0-.6.3 2.5 2.5 0 0 0-.8 1.9 4.4 4.4 0 0 0 .9 2.3 10 10 0 0 0 3.8 3.4c1.4.6 2 .6 2.7.5.4-.1 1.3-.5 1.5-1s.2-1 .1-1.1c-.1-.1-.2-.2-.4-.3Z" /></svg>;
}
/** עיגול צבעוני עם האייקון — ירוק לוואטסאפ, סגול ל-SMS (בתוך כפתור השליחה ובהודעות) */
export function SendDot({ k }: { k: 'wa' | 'sms' }) {
  return <span className={'sdot ' + k} aria-hidden="true">{k === 'wa' ? <WaGlyph /> : <SmsGlyph />}</span>;
}
