'use client';
// The small floating button (bottom-left) for the secretariat: a request to change this app goes straight to Claude,
// which edits the app and deploys it. Typed or dictated. Shown only to whoever the server lets in (the admins).
import { useEffect, useRef, useState } from 'react';

type Status = { ready: boolean; setup?: boolean };
type Rec = { stop: () => void; start: () => void; lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

const ORANGE = '#C96442';
const CLAUDE = '#DE6845';   // the orange of Claude's icon
const card: React.CSSProperties = { position: 'fixed', zIndex: 95, left: 14, bottom: 'calc(70px + env(safe-area-inset-bottom))', width: 'min(360px, calc(100vw - 28px))',
  background: '#fff', color: '#1d2420', borderRadius: 18, boxShadow: '0 18px 48px -12px rgba(20,30,25,.45), 0 0 0 1px rgba(20,30,25,.06)', padding: 14, direction: 'rtl',
  fontFamily: 'inherit', fontSize: 15, animation: 'ce-in .18s cubic-bezier(.2,.9,.3,1) both' };
const btn: React.CSSProperties = { border: 0, borderRadius: 12, padding: '9px 14px', font: 'inherit', fontWeight: 700, cursor: 'pointer' };
const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d9ddd8', borderRadius: 12, padding: '10px 12px', font: 'inherit', fontSize: 15, background: '#fafaf8', color: 'inherit', outline: 'none' };

/** Claude's symbol, traced from the official icon (symbol only — no frame) */
export const Spark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 330 331" aria-hidden="true"><path fill={CLAUDE} d="M 87.7 1.0 C 84.1 3.2, 76 15.1, 76 18.4 C 76 25.8, 79.1 33.4, 89.8 51.3 C 110.5 86.1, 129.2 120.1, 128.2 121.1 C 127.2 122.1, 92.9 97.3, 64.8 75.2 C 50.7 64.1, 48.2 62.8, 40.2 62.2 L 33.9 61.7 29.4 66.6 C 24.8 71.4, 24.8 71.5, 25.5 77 C 27.1 90.0, 26.8 89.8, 91.5 133.0 C 129.9 158.6, 131.3 159.6, 130.2 161.3 C 129.7 162.2, 127.2 162.1, 100 159.5 C 73.9 157.0, 8.3 152.9, 6.3 153.6 C -0.5 156.0, -1.5 161.3, 3.5 167.6 C 9.1 174.4, 13.7 174.8, 102.5 177.5 C 136.1 178.5, 136.7 179.1, 116 190.6 C 43.5 231.0, 34 237.6, 34 248 C 34 254.3, 39.0 257.3, 48.3 256.6 L 56.2 256.0 99.5 227.9 C 123.4 212.4, 143.3 199.9, 143.9 200.1 C 144.4 200.3, 141.7 204.3, 137.8 209 C 125.9 223.2, 79.7 282.7, 76.2 288.2 C 72.1 294.7, 71.8 300.1, 75.3 302.5 C 79.4 305.1, 83.3 305.8, 86.6 304.5 C 92.5 302.0, 113.7 277.2, 134.9 247.9 C 164.1 207.7, 164.3 207.5, 162.1 217.8 C 161.5 220.5, 160.3 227.6, 159.4 233.6 C 158.5 239.6, 155.1 257.5, 151.8 273.5 C 143.2 315.2, 143.4 314.1, 144.9 317.9 C 146.6 321.9, 150.1 326.2, 154.0 329.0 L 156.9 331.0 162.5 328.4 C 171.0 324.4, 170.5 326.2, 175.0 278.9 C 180.4 220.8, 180.3 221.9, 181.5 221.8 C 182.0 221.8, 186.7 228.9, 192.0 237.6 C 213.0 272.7, 234.8 303.5, 239.1 304.3 C 244.5 305.4, 248.4 305.0, 251.7 302.9 C 256.0 300.3, 256.3 299.3, 255.5 290.3 L 254.8 282.7 235.9 254.3 C 225.5 238.7, 217 225.2, 217 224.4 C 217 222.2, 218.8 223.7, 239 240.9 C 259.4 258.5, 286.3 279, 288.9 279 C 291.2 279, 294.8 275.4, 295.6 272.3 C 296.9 267.1, 294.3 264.3, 261 234.0 C 220.7 197.4, 215.3 192, 219.0 192 C 219.6 192, 241.0 196.9, 266.5 203.0 L 312.8 214.1 321.1 209.8 C 329.4 205.5, 329.5 205.4, 329.8 201.2 C 330.1 197.1, 329.8 196.6, 323.7 190.5 C 314.8 181.6, 313.6 181.4, 251 178.9 C 224.8 177.9, 216.0 176.9, 221 175.6 C 234.1 172.1, 259.8 166.2, 280.0 162.0 C 322.3 153.2, 323.2 152.9, 327.0 146.6 C 331.0 140.1, 329.4 135.4, 322.0 132.0 L 316.9 129.6 305.7 131.3 C 299.5 132.3, 280.0 136.0, 262.2 139.5 C 226.8 146.6, 228 146.4, 228 144.8 C 228 140.7, 247.2 113.0, 271.3 82.5 C 288.0 61.3, 289.7 48.8, 277.3 39.0 C 265.1 29.4, 249.3 43.2, 204.3 102.2 C 188.9 122.4, 189.1 122.8, 196.0 86.2 C 209.6 14.4, 209.6 14.4, 198.5 7.5 L 193.8 4.6 189.2 7.0 C 180.2 11.8, 177.8 18.3, 175.5 44.1 C 174.6 54.2, 173.2 69.0, 172.4 77 C 170.7 93.0, 168.0 121.7, 168.0 123.8 C 167.9 127.3, 165.6 123.6, 163.0 115.9 C 161.4 111.3, 155.1 97.8, 148.9 86 C 137.5 64.1, 129.3 46.9, 117.9 21.2 C 114.5 13.3, 110.5 5.8, 109.2 4.5 C 105.5 0.7, 91.9 -1.3, 87.7 1.0" /></svg>
);
/** the word "Claude" in the logo's own lettering */
export const Wordmark = ({ height = 12 }: { height?: number }) => (
  <svg height={height} width={height * 594 / 142} viewBox="0 0 594 142" aria-label="Claude" role="img"><path fill="currentColor" d="M 162 0.9 C 161.1 1.4, 155.5 3.2, 149.5 5.0 C 133.7 9.6, 132.4 11.7, 142.4 16.6 C 145.5 18.1, 148.0 19.8, 148.0 20.4 C 148.0 21.0, 148.0 45.0, 148.0 73.9 C 148.0 132.9, 148.5 128.8, 140.2 131.2 C 135.5 132.5, 134.4 134.3, 135.6 138.2 C 136.1 139.9, 137.8 140.0, 159.3 139.7 L 182.5 139.5 182.5 136.0 C 182.5 132.8, 182.2 132.5, 178.1 131.3 C 169.2 128.7, 169.9 134.6, 170.0 64.9 C 170.0 31.0, 169.7 2.5, 169.4 1.6 C 168.7 -0.1, 164.5 -0.4, 162 0.9 M 481 0.9 C 480.1 1.4, 474.3 3.3, 468.1 5.1 C 452.9 9.5, 451.5 12.3, 462.0 16.9 C 464.7 18.0, 467.0 19.4, 467.0 20.0 C 467.4 33.9, 466.9 50.5, 466.0 50.8 C 465.4 51.0, 463.4 50.4, 461.6 49.6 C 448.5 43.3, 427.5 46.1, 414.6 55.8 C 387.1 76.5, 390.0 129.3, 419.1 138.4 C 422.0 139.3, 425.2 140.5, 426.2 141.0 C 433.0 144.7, 452.1 140.1, 461.5 132.3 C 467.0 127.8, 467.8 128.0, 466.9 133.6 C 465.9 140.6, 466.5 142, 470.9 142 C 472.9 142, 474.9 141.6, 475.3 141.2 C 475.7 140.8, 480.7 139.7, 486.3 138.7 C 491.9 137.7, 497.1 136.7, 498 136.5 C 498.8 136.3, 500.0 136.1, 500.6 136.0 C 502.1 135.9, 502.7 133.1, 502.0 130 C 501.3 127.4, 501.1 127.3, 496.1 127.1 C 494.5 127.0, 492.2 126.2, 491.0 125.2 L 488.9 123.5 488.9 64.0 C 488.9 31.4, 489.1 4.4, 489.4 4.2 C 491.9 1.6, 484.6 -1.1, 481 0.9 M 61.8 4.4 C 61.6 4.6, 60.1 5.1, 58.4 5.4 C 56.8 5.7, 54.2 6.2, 52.6 6.5 C 23.8 12.0, 0.8 41.7, 0.5 74 C 0.3 103.0, 15.4 125.9, 42.0 136.6 C 59.8 143.8, 88.0 143.3, 112.2 135.3 C 122.4 132.0, 123.9 130.7, 124.5 124.5 C 124.8 121.7, 125.2 117.7, 125.5 115.5 C 125.7 113.3, 126.1 109.2, 126.4 106.4 C 126.6 103.5, 127.0 100.7, 127.1 100.0 C 127.5 98.6, 123.1 97.0, 120.2 97.4 C 119.1 97.5, 116.8 100.8, 114.2 106.0 C 105.8 122.7, 95.7 129.1, 77.5 129.3 C 65.6 129.5, 62.0 128.8, 54.5 125.4 C 19.6 109.5, 16.1 36.9, 49.4 20.6 C 72.4 9.3, 100.2 18.1, 109.3 39.5 C 112.0 45.7, 112.4 46.2, 114.7 46.6 C 120.8 47.5, 122.2 45.6, 121.4 37.2 C 121.0 32.9, 120.8 27.1, 120.8 24.1 C 121.0 17.0, 120.0 15.5, 112.6 12.0 C 101.7 6.9, 91.0 4.7, 75.9 4.3 C 68.4 4.1, 62.1 4.1, 61.8 4.4 M 223 46.5 C 205.5 49.6, 196 57.5, 196 69.0 C 196 77.7, 198.8 79.7, 209.1 78.3 L 215.5 77.5 215.7 69.8 C 216.1 59.5, 219.0 56.4, 228.0 56.6 C 240.7 56.8, 246.9 64.0, 247.2 78.7 C 247.3 84.4, 248.2 83.9, 225.0 90.9 C 199.1 98.7, 195.7 100.6, 192.3 108.6 C 187.0 121.1, 195.8 140, 206.9 140 C 208.0 140, 209.1 140.4, 209.5 141 C 210.3 142.3, 224.6 142.3, 225.5 141 C 225.8 140.4, 226.7 140, 227.5 140 C 230.3 140, 237.9 135.8, 242.4 131.8 C 247.8 127.1, 248.2 127.1, 251.2 132.8 C 252.4 135.2, 254.8 137.9, 256.5 138.8 C 258.1 139.7, 259.6 140.8, 259.8 141.2 C 261.3 144.7, 281.3 138.6, 284.3 133.8 C 286.6 130.1, 283.5 126.8, 278.3 127.3 C 273.3 127.8, 269.0 125.0, 268.9 121.2 C 268.8 67.8, 268.2 63.6, 259.8 55.1 C 253.3 48.5, 235.5 44.4, 223 46.5 M 310.9 46.3 C 310.6 46.5, 308.2 47.0, 305.5 47.3 C 282.9 49.8, 282 50.1, 282 54.5 C 282 58.3, 282.3 58.6, 286.9 59.4 C 295.8 61.0, 295.8 60.9, 295.9 93.9 C 296.0 108.6, 296.4 122.0, 296.9 123.6 C 299.0 131.2, 305.3 138.4, 310.7 139.5 C 312.2 139.8, 314.2 140.5, 315.2 141.0 C 323.2 145.3, 343.6 138.8, 352.4 129.1 C 355.4 125.7, 356.1 126.5, 355.4 132.3 C 354.3 141.2, 357.4 144.4, 363.8 141.1 C 364.7 140.6, 367.5 139.9, 370 139.6 C 372.4 139.3, 375.4 138.8, 376.6 138.6 C 377.7 138.3, 380.2 137.9, 382.1 137.6 C 388.7 136.5, 390.3 135.5, 390.6 132.1 C 390.8 129.0, 389.8 127.7, 387 127.3 C 376.2 125.7, 376.7 128.0, 377.1 83.8 C 377.3 63.6, 377.1 46.8, 376.8 46.4 C 376.2 45.9, 364.8 47.0, 356.9 48.5 C 356.1 48.6, 352.8 49.1, 349.6 49.5 C 339.2 50.8, 339.3 59.3, 349.7 59.9 C 350.5 59.9, 352.1 61.1, 353.5 62.4 L 356 64.9 356 90.8 L 356 116.8 353.4 118.8 C 340.7 128.8, 322.6 128.5, 318.3 118.2 C 316.8 114.6, 316.2 59.6, 317.5 52.3 C 318.4 47.7, 313.9 43.6, 310.9 46.3 M 541.6 47.5 C 511.2 55.7, 497.5 90.7, 513.2 120.3 C 517.9 129.2, 532.0 140, 538.8 140 C 539.9 140, 541.1 140.4, 541.5 141 C 542.2 142.2, 559.6 142.3, 560.4 141.1 C 560.7 140.6, 562.4 140.0, 564.3 139.7 C 578.6 137.3, 594 121.6, 594 109.3 C 594 102.9, 590.8 103.3, 584.6 110.4 C 572.5 124.4, 550.5 127.2, 537.2 116.3 C 532.4 112.4, 526.3 101.2, 528.0 99.5 C 528.5 98.9, 542.8 94.2, 559.7 88.9 L 590.5 79.4 590.3 76.1 C 589.8 66.4, 578.9 53.0, 568 48.8 C 561.3 46.2, 548.6 45.6, 541.6 47.5 M 438 58.0 C 410.8 63.3, 409.6 117.5, 436.5 124.8 C 446.3 127.5, 461.0 124.4, 465.8 118.6 C 468.1 115.9, 467.5 73.9, 465.1 68.6 C 461.0 59.4, 451.0 55.5, 438 58.0 M 541.2 59.7 C 534.2 61.0, 526.4 72.3, 525.4 82.5 C 524.7 89.9, 524.4 89.9, 547 82.9 C 568.3 76.3, 568.5 76.2, 567.6 72.7 C 565.0 62.4, 554.3 57.1, 541.2 59.7 M 232 98.3 C 214.0 104.3, 212.6 105.4, 212.7 113.4 C 212.8 128.2, 230.2 132.1, 244.3 120.6 C 247.1 118.3, 247.1 118.2, 247.1 106.4 C 247.1 92.2, 248.3 92.8, 232 98.3" /></svg>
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
          background: 'transparent', padding: 0, color: CLAUDE, filter: 'drop-shadow(0 1px 2px rgba(20,30,40,.25))', cursor: 'pointer' }}>
        <Spark size={lift ? 18 : 22} />
      </button>}
    </>
  );
}
