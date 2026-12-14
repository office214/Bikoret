'use client';
// The small floating button (bottom-left) for the secretariat: a request to change this app goes straight to Claude,
// which edits the app and deploys it. Typed or dictated. Shown only to whoever the server lets in (the admins).
import { useEffect, useRef, useState } from 'react';

type Status = { ready: boolean; setup?: boolean };
type Rec = { stop: () => void; start: () => void; lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

const ORANGE = '#C96442';
const CLAUDE = '#D97757';   // the orange of Claude's icon
const card: React.CSSProperties = { position: 'fixed', zIndex: 95, left: 14, bottom: 'calc(70px + env(safe-area-inset-bottom))', width: 'min(360px, calc(100vw - 28px))',
  background: '#fff', color: '#1d2420', borderRadius: 18, boxShadow: '0 18px 48px -12px rgba(20,30,25,.45), 0 0 0 1px rgba(20,30,25,.06)', padding: 14, direction: 'rtl',
  fontFamily: 'inherit', fontSize: 15, animation: 'ce-in .18s cubic-bezier(.2,.9,.3,1) both' };
const btn: React.CSSProperties = { border: 0, borderRadius: 12, padding: '9px 14px', font: 'inherit', fontWeight: 700, cursor: 'pointer' };
const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d9ddd8', borderRadius: 12, padding: '10px 12px', font: 'inherit', fontSize: 15, background: '#fafaf8', color: 'inherit', outline: 'none' };

/** a plain sparkle, drawn here */
export const Spark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12.0 9.8L12.0 1.8M13.0 10.0L15.9 4.3M13.9 10.8L21.0 6.4M14.2 11.9L20.2 11.7M13.9 13.0L20.8 16.7M13.0 13.9L16.2 19.9M12.0 14.2L12.0 22.4M11.0 13.9L8.1 19.4M10.1 13.1L2.8 17.3M9.8 12.0L3.2 12.0M10.1 10.9L3.5 7.1M10.9 10.1L7.7 4.6" stroke={CLAUDE} strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="12" cy="12" r="2.6" fill={CLAUDE} />
  </svg>
);
const Mic = ({ on }: { on: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {on ? <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" /> : <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>}
  </svg>
);

/** a link's secrets (key=, t=, token=) never leave the page */
const pageNow = () => location.pathname + location.search.replace(/([?&](?:t|key|token|k)=)[^&#]+/gi, '$1…') + location.hash;

// above: a bottom bar (CSS selector) the button sits above, when it's on screen
export default function ClaudeEdit({ endpoint = '/api/claude-edit', only, above }: { endpoint?: string; only?: string[]; above?: string }) {
  const [st, setSt] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [rec, setRec] = useState(false);
  const [setup, setSetup] = useState({ url: '', token: '' });
  const [lift, setLift] = useState(0);
  const [tabbed, setTabbed] = useState(false);   // יש לשונית Claude בסרגל למטה — אז אין כפתור צף
  const recRef = useRef<Rec | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (only && !only.some((p) => location.pathname.startsWith(p))) return;
    fetch(endpoint, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j) return;
      setSt(j);
      (window as unknown as { __ceReady?: boolean }).__ceReady = true;
      dispatchEvent(new Event('claude-edit:ready'));     // הלשונית "Claude" בסרגל למטה מופיעה
    }).catch(() => {});
  }, [endpoint]);
  // לחיצה על הלשונית "Claude" פותחת / סוגרת את החלון
  useEffect(() => {
    const t = () => setOpen((o) => !o);
    addEventListener('claude-edit:toggle', t); return () => removeEventListener('claude-edit:toggle', t);
  }, []);
  useEffect(() => { dispatchEvent(new CustomEvent('claude-edit:state', { detail: open })); }, [open]);
  useEffect(() => { if (open && st?.ready) setTimeout(() => ta.current?.focus(), 60); if (!open) recRef.current?.stop(); }, [open, st?.ready]);
  useEffect(() => { if (err) setErr(''); }, [text, setup.url, setup.token]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [open]);
  useEffect(() => {
    if (!above || !st) return;
    const m = () => {
      const el = document.querySelector(above); const h = el ? Math.max(0, innerHeight - el.getBoundingClientRect().top) : 0; setLift((x) => (x === h ? x : h));
      const tb = !!document.querySelector('[data-claude-tab]'); setTabbed((x) => (x === tb ? x : tb));
    };
    m(); const t = setInterval(m, 800); addEventListener('resize', m);
    return () => { clearInterval(t); removeEventListener('resize', m); };
  }, [above, st]);
  if (!st) return null;

  const SR = typeof window !== 'undefined' ? ((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as (new () => Rec) | undefined : undefined;
  function talk() {
    if (rec) { recRef.current?.stop(); return; }
    if (!SR) return;
    const r = new SR();
    r.lang = 'he-IL'; r.continuous = true; r.interimResults = true;
    const base = text.trim() ? text.trim() + ' ' : '';
    r.onresult = (e) => { let s = ''; for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; setText(base + s); };
    r.onend = () => setRec(false);
    r.onerror = (e) => { setRec(false); if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setErr('אין הרשאה למיקרופון בדפדפן'); };
    try { r.start(); recRef.current = r; setRec(true); } catch { setRec(false); }
  }
  async function post(body: unknown) {
    const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'השליחה נכשלה');
    return j;
  }
  async function send() {
    if (!text.trim() || busy) return;
    recRef.current?.stop();
    setBusy(true); setErr('');
    try {
      const j = await post({ text, page: pageNow(), device: innerWidth < 700 ? 'phone' : 'desktop', width: innerWidth });
      setSent(j.url || ''); setText('');
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  async function save() {
    setBusy(true); setErr('');
    try { await post({ action: 'setup', url: setup.url, token: setup.token }); setSt({ ...st!, ready: true }); setSetup({ url: '', token: '' }); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <>
      <style>{`@keyframes ce-in{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:none}}
        @keyframes ce-pulse{0%,100%{box-shadow:0 0 0 0 rgba(201,100,66,.45)}50%{box-shadow:0 0 0 8px rgba(201,100,66,0)}}
        .ce-fab{transition:transform .15s}.ce-fab:active{transform:scale(.92)}@media print{.ce-fab,.ce-card{display:none!important}}`}</style>
      {open && (
        <div className="ce-card" style={{ ...card, bottom: lift ? lift + 10 : card.bottom }} role="dialog" aria-label="תיקון באפליקציה">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <span style={{ display: 'flex' }}><Spark size={20} /></span>
            <b style={{ flex: 1 }}>מה לתקן כאן?</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="סגירה" style={{ ...btn, padding: '4px 8px', background: 'transparent', color: '#7a827d', fontSize: 18 }}>✕</button>
          </div>
          {sent !== null ? (
            <div>
              <p style={{ margin: '0 0 10px' }}>נשלח ✓ – Claude עובד על זה. כשיסיים זה יעלה לבד לאוויר (בערך שתי דקות אחרי).</p>
              <div style={{ display: 'flex', gap: 8 }}>
                {sent && <a href={sent} target="_blank" rel="noreferrer" style={{ ...btn, background: ORANGE, color: '#fff', textDecoration: 'none' }}>לצפייה בעבודה</a>}
                <button type="button" onClick={() => setSent(null)} style={{ ...btn, background: '#eef0ec', color: 'inherit' }}>בקשה נוספת</button>
              </div>
            </div>
          ) : !st.ready ? (
            st.setup ? (
              <div style={{ display: 'grid', gap: 8 }}>
                <p style={{ margin: 0, fontSize: 14, color: '#5c6660' }}>חיבור חד־פעמי: מדביקים את הכתובת והטוקן של ה-API trigger מ-claude.ai/code/routines.</p>
                <input dir="ltr" style={field} value={setup.url} onChange={(e) => setSetup({ ...setup, url: e.target.value })} placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_…/fire" />
                <input dir="ltr" type="password" autoComplete="off" style={field} value={setup.token} onChange={(e) => setSetup({ ...setup, token: e.target.value })} placeholder="sk-ant-oat01-…" />
                {err && <p style={{ margin: 0, color: '#b42318', fontSize: 14 }}>{err}</p>}
                <button type="button" disabled={busy || !setup.url || !setup.token} onClick={save} style={{ ...btn, background: ORANGE, color: '#fff', opacity: busy || !setup.url || !setup.token ? 0.5 : 1 }}>{busy ? 'שומר…' : 'שמירה'}</button>
              </div>
            ) : <p style={{ margin: 0 }}>החיבור לקלוד עוד לא הוגדר – מגדירים אותו פעם אחת בשירותי המזכירות (בכפתור הזה שם).</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              <textarea ref={ta} rows={4} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} style={{ ...field, resize: 'vertical', minHeight: 96 }}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }} />
              {err && <p style={{ margin: 0, color: '#b42318', fontSize: 14 }}>{err}</p>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" disabled={busy || !text.trim()} onClick={send} style={{ ...btn, flex: 1, background: ORANGE, color: '#fff', opacity: busy || !text.trim() ? 0.5 : 1 }}>{busy ? 'שולח…' : 'שליחה לקלוד'}</button>
                {SR && <button type="button" onClick={talk} aria-label={rec ? 'עצירת ההקלטה' : 'הקלטה'} title={rec ? 'עצירת ההקלטה' : 'הקלטה'}
                  style={{ ...btn, padding: '9px 12px', display: 'flex', background: rec ? '#b42318' : '#eef0ec', color: rec ? '#fff' : 'inherit', animation: rec ? 'ce-pulse 1.4s infinite' : undefined }}><Mic on={rec} /></button>}
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: '#7a827d' }}>המסך הזה והמכשיר נשלחים יחד עם הבקשה.</p>
            </div>
          )}
        </div>
      )}
      {!tabbed && <button type="button" className="ce-fab" onClick={() => setOpen((o) => !o)} aria-label="תיקון באפליקציה עם Claude" title="תיקון באפליקציה עם Claude"
        style={{ position: 'fixed', zIndex: 95, left: lift ? 4 : 12, bottom: lift ? lift - 34 : 'calc(12px + env(safe-area-inset-bottom))', width: lift ? 28 : 38, height: lift ? 28 : 38, borderRadius: '50%', border: 0, display: 'grid', placeItems: 'center',
          background: '#fff', color: CLAUDE, boxShadow: '0 6px 18px -6px rgba(20,30,40,.28), 0 2px 5px rgba(20,30,40,.08), 0 0 0 1px rgba(20,30,40,.05)', cursor: 'pointer' }}>
        <Spark size={lift ? 18 : 22} />
      </button>}
    </>
  );
}
