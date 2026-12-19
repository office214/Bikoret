'use client';
/*
 * סימון נוכחים בקול: לוחצים על המיקרופון ואומרים שמות של תלמידים שנמצאים.
 * הדיבור הופך לטקסט בזיהוי הדיבור המובנה בדפדפן (חינם, בלי מפתח), וההתאמה לשמות נעשית כאן —
 * מול רשימת התלמידים של הביקורת הפתוחה בלבד. שום שם לא נשלח ל-AI.
 *  - התאמה ברורה לתלמיד שעוד בסטטוס ההתחלתי → מסומן "נוכח" מיד (עם ביטול).
 *  - התאמה לא ברורה (כמה מתאימים / לא בטוח) או תלמיד שכבר סומן אחרת → כרטיסייה "לבדיקה" בחלונית.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, columnOf, errMsg, NO_ANSWER, StatusTag, useUi, type Status } from './kit';
import type { Entry } from './App';

/* ---------- התאמת שמות ---------- */

const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
export const norm = (s: string) => s
  .replace(/[\u0591-\u05C7]/g, '')
  .replace(/[ךםןףץ]/g, (c) => FINALS[c])
  .replace(/[^\u05D0-\u05EA\s]/g, ' ')
  .replace(/\s+/g, ' ').trim();
// "שלד" צלילי: בלי אמות קריאה ועם אותיות שנשמעות אותו דבר — סופג טעויות זיהוי וכתיב
const SOUND: Record<string, string> = { 'ח': 'כ', 'ק': 'כ', 'ט': 'ת', 'ש': 'ס', 'ע': 'א', 'ב': 'ב', 'ו': '' , 'י': '' };
const skel = (s: string) => s.split(' ').map((w) => w[0] === 'ו' || w[0] === 'י' ? w[0] + [...w.slice(1)].map((c) => SOUND[c] ?? c).join('') : [...w].map((c) => SOUND[c] ?? c).join('')).join(' ');

function lev(a: string, b: string) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
// לתצוגה: אותיות סופיות בסוף מילה
const TO_FINAL: Record<string, string> = { 'כ': 'ך', 'מ': 'ם', 'נ': 'ן', 'פ': 'ף', 'צ': 'ץ' };
const show = (s: string) => s.replace(/([כמנפצ])(?=\s|$)/g, (c) => TO_FINAL[c]);
const sim = (a: string, b: string) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);
const score = (heard: string, form: string) => Math.max(sim(heard, form), 0.96 * sim(skel(heard), skel(form)));

type Person = { id: string; forms: { s: string; full: boolean }[] };
export type Hit = { kind: 'ok' | 'amb' | 'low'; ids: string[]; heard: string; score: number; off?: boolean };   // off: נאמר שהוא לא פה (תיקון)

const STOP = new Set(['גם', 'ו', 'את', 'של', 'פה', 'כאן', 'נוכח', 'נוכחים', 'הנה', 'עוד', 'אחד', 'ואז', 'כן', 'לא', 'יש', 'זה', 'הוא', 'ה', 'נמצא', 'נמצאים', 'הגיע', 'הגיעו', 'פו'] );

/** מפרק משפט מדובר לשמות: בכל מקום מנסים 3/2/1 מילים מול "משפחה פרטי", "פרטי משפחה", משפחה לבד או פרטי לבד */
export function parse(text: string, people: Person[]): Hit[] {
  const words = norm(text).split(' ').filter(Boolean);
  const out: Hit[] = [];
  let i = 0;
  while (i < words.length) {
    let best: { w: number; s: number; scores: Map<string, number>; heard: string } | null = null;
    for (let w = Math.min(3, words.length - i); w >= 1; w--) {
      const raw = words.slice(i, i + w).join(' ');
      // "וכהן" — ו' החיבור נדבקת לשם
      const variants = raw[0] === 'ו' && raw.length > 3 ? [raw, raw.slice(1)] : [raw];
      const scores = new Map<string, number>();
      let top = 0;
      for (const p of people) {
        let s = 0;
        for (const f of p.forms) for (const v of variants) s = Math.max(s, score(v, f.s));
        if (s > 0.55) scores.set(p.id, s);
        if (s > top) top = s;
      }
      // מעדיפים שם מלא (כמה מילים) כשהוא טוב; אחרת — הכי טוב שנמצא
      if (top >= 0.84 && w > 1) { best = { w, s: top, scores, heard: raw }; break; }
      if (!best || top > best.s) best = { w, s: top, scores, heard: raw };
    }
    if (!best || best.s < 0.62) {
      const word = words[i];
      if (word.length >= 3 && !STOP.has(word) && best && best.s >= 0.5) out.push({ kind: 'low', ids: top3(best.scores), heard: word, score: best.s });
      i++; continue;
    }
    const near = [...best.scores.entries()].filter(([, s]) => s >= best!.s - 0.06).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const kind: Hit['kind'] = best.s >= 0.8 ? (near.length === 1 ? 'ok' : 'amb') : 'low';
    out.push({ kind, ids: kind === 'low' ? top3(best.scores) : near.slice(0, 6), heard: best.heard, score: best.s });
    i += best.w;
  }
  return out;
}
const top3 = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id);

export function people(entries: Iterable<Entry>): Person[] {
  return [...entries].map((e) => {
    const L = norm(e.last_name || ''), F = norm(e.first_name || '');
    const forms = [{ s: `${L} ${F}`.trim(), full: true }, { s: `${F} ${L}`.trim(), full: true }];
    if (L) forms.push({ s: L, full: false });
    if (F) forms.push({ s: F, full: false });
    return { id: e.id, forms };
  });
}

/* ---------- התמלול והכרטיסיות — בשרת, משותפים לכל מבצעי הביקורת ---------- */

export type VName = { n: string; r: 'ok' | 'check' | 'already' | 'undone' | 'off' | 'skip' | 'none'; id?: string; prev?: string };
export type LogLine = { id: number; by: string; dev?: string; s: number; at: number; text: string; names: VName[] };

/** מזהה של המכשיר הזה — כך "אני" מזוהה בוודאות, גם אם שני מבצעים נכנסו עם אותו שם */
let devId = '';
export function myDev() {
  if (devId) return devId;
  try { devId = localStorage.getItem('bk_dev') || ''; } catch {}
  if (!devId) {
    devId = Math.random().toString(36).slice(2, 12);
    try { localStorage.setItem('bk_dev', devId); } catch {}
  }
  return devId;
}
/** שם להצגה: השם שהוזן בכניסה; בכניסה עם Google — החלק שלפני ה-@ */
export const who = (by: string) => (by.includes('@') ? by.split('@')[0] : by);
const isMine = (l: LogLine, me: string) => (l.dev ? l.dev === myDev() : !l.by || l.by === me);
export type VoiceItem = { id: number; at: number; heard: string; ids: string[]; why: 'amb' | 'low' | 'marked'; by: string };

/** הסטטוס ההתחלתי: בפנימית "לא ענה", באמת "חסר" בלי הערה */
export const isInitial = (e: Entry, real: boolean) => (real ? e.status === 'חסר' && !e.note : e.status === NO_ANSWER);

export function useVoiceData(reviewId: number | undefined, fast: boolean) {
  const [log, setLog] = useState<LogLine[]>([]);
  const [items, setItems] = useState<VoiceItem[]>([]);
  const idRef = useRef(reviewId);
  idRef.current = reviewId;
  const load = useCallback(async () => {
    if (!reviewId) { setLog([]); setItems([]); return; }
    try {
      const r = await api<{ log: LogLine[]; items: VoiceItem[] }>(`/api/review/${reviewId}/voice`);
      if (idRef.current === reviewId) { setLog(r.log); setItems(r.items); }
    } catch {}
  }, [reviewId]);
  useEffect(() => {
    load();
    if (!reviewId) return;
    // מה שאחרים אמרו / טיפלו מגיע תוך כמה שניות
    const t = setInterval(() => { if (!document.hidden) load(); }, fast ? 4000 : 10000);
    return () => clearInterval(t);
  }, [load, reviewId, fast]);
  const post = useCallback(<T,>(b: Record<string, unknown>) => api<T>(`/api/review/${reviewId}/voice`, { body: b }), [reviewId]);
  const done = useCallback(async (itemId: number) => {
    setItems((l) => l.filter((x) => x.id !== itemId));
    try { await post({ op: 'done', itemId }); } catch {}
    load();
  }, [post, load]);
  return { log, items, setLog, load, post, done };
}
export type VoiceData = ReturnType<typeof useVoiceData>;

/* ---------- המיקרופון ---------- */

type SR = {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
};
const getSR = (): (new () => SR) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

type Pop = { id: number; n: string; kind: 'ok' | 'off' };
/** מילים שהופכות משפט לתיקון ("כהן לא פה", "תמחק את לוי", "טעות — פרידמן לא") */
const NEG = /(^|\s)(לא (פה|כאנ|נמצא|נוכח|הגיע)|אינו|תמחק|תבטל|למחוק|לבטל|טעות|בטל)(\s|$)/;

/** בזמן ההקלטה: ✓ שם / ✕ שם קופץ לרגע לתוך המסך ויוצא */
export function VoicePops({ pops }: { pops: Pop[] }) {
  if (!pops.length) return null;
  return (
    <div className="vpops" aria-live="polite">
      {pops.map((p) => (
        <div key={p.id} className={'vpop ' + p.kind}>
          <span className="vpop-ic" aria-hidden="true">{p.kind === 'ok' ? '✓' : '✕'}</span>
          {p.n}{p.kind === 'off' ? ' — הוסר' : ''}
        </div>
      ))}
    </div>
  );
}

/** עוצמת הקול עכשיו (0–1) — הקו הרץ בחלונית קורא ממנה, בלי רינדור של React */
let level = 0;

/** קו רץ (כמו בממשק של Claude): כל כמה עשיריות שנייה נכנסת מקף חדש לפי הקול, והקו זז הלאה. צבע אחיד. */
function Wave() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d');
    if (!g) return;
    const STEP = 6, BAR = 3;
    let hist: number[] = [], raf = 0, last = 0, smooth = 0;
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 60) return;
      last = t;
      const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      smooth = Math.max(level, smooth * 0.6);
      level *= 0.9;                                          // בלי קול חדש — יורד לאט חזרה לנקודות
      const n = Math.ceil(w / STEP) + 1;
      hist = [smooth, ...hist].slice(0, n);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = getComputedStyle(c).color;
      hist.forEach((v, i) => {
        const bh = Math.max(BAR, Math.min(h, v * h * 1.25));
        const x = i * STEP;                                  // החדש ליד הכפתור (שמאל), וזז ימינה
        g.globalAlpha = Math.max(0.25, 1 - (i / n) * 0.7);
        g.beginPath();
        g.roundRect(x, (h - bh) / 2, BAR, bh, BAR / 2);
        g.fill();
      });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="vl-wave" aria-hidden="true" />;
}

/**
 * בזמן ההקלטה: חלונית בגובה הכפתור שיוצאת ממנו (הכפתור — חץ שליחה — בתוכה, בקצה), ובתוכה המילים שנשמעו
 * (עם השמות שסומנו) וקו רץ לפי הקול. X בצד השני מבטל את ההקלטה. נסגרת לתוך הכפתור.
 */
export function VoiceLive({ v, me }: { v: ReturnType<typeof useVoice>; me: string }) {
  const [shown, setShown] = useState(v.on);
  useEffect(() => {
    if (v.on) { setShown(true); return; }
    const t = setTimeout(() => setShown(false), 280);          // אנימציית הסגירה
    return () => clearTimeout(t);
  }, [v.on]);
  if (!shown) return null;
  const lines = v.log.filter((l) => l.s === v.sessAt && isMine(l, me)).slice(-3);
  return (
    <div className={'vlive' + (v.on ? ' open' : ' closing')} role="status" aria-live="polite">
      <button type="button" className="vl-x" onClick={v.cancel} aria-label="ביטול ההקלטה" disabled={!v.on}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <div className="vl-mid">
        <div className="vl-text">
          <p className="vl-line">
            {!lines.length && !v.caption && !v.thinking && <span className="vl-hint">אמור שמות של מי שנמצא…</span>}
            {lines.map((l) => (
              <Fragment key={l.id}>
                {l.text}{' '}
                {l.names.map((x, j) => (
                  <span key={j} className={'vl-n ' + x.r}>{x.r === 'ok' ? '✓ ' : x.r === 'off' ? '✕ ' : x.r === 'check' ? '? ' : ''}{x.n}</span>
                ))}{' '}
              </Fragment>
            ))}
            {v.caption && <span className="interim">{v.caption} </span>}
            {v.queued && <span className="vl-hint">ממתין ל-AI… </span>}
            {v.thinking && <span className="vl-dots" aria-label="מזהה"><i /><i /><i /></span>}
          </p>
        </div>
        <Wave />
      </div>
    </div>
  );
}

/* ---------- הקלטה לזיהוי ב-AI (כל דפדפן): קטעים לפי הפסקות בדיבור, בפורמט WAV ---------- */

const RATE = 16000;
/** קטע דיבור נחתך אחרי שתיקה כזו */
const GAP_MS = 700;
/** קטע ארוך — נחתך כבר בהפסקה קצרה, ולא יותר מזה בכל מקרה */
const SOFT_MS = 9000, HARD_MS = 15000;
/** לא יותר מקריאה אחת ל-Gemini בכל 4 שניות: שמות שנאמרים ברצף מצטרפים לאותו קטע (בתוך המכסה החינמית) */
const MIN_GAP_SEND = 4000;
/** כשחותכים באמצע דיבור — הסוף נכנס גם לקטע הבא, שלא ייחתך שם באמצע (כפילות מסוננת) */
const OVERLAP_MS = 800;
/** כמה שומרים מלפני תחילת הדיבור, וכמה ממשיכים לשמוע אחרי הלחיצה על סיום */
const PRE_MS = 600, TAIL_MS = 700;

function wav(chunks: Float32Array[], rate: number): string {
  // דגימה מחדש ל-16kHz (ממוצע) ו-PCM של 16 ביט
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / RATE, n = Math.floor(total / ratio);
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (p: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += all[j];
    const x = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

type Mic = { stop(flush: boolean): void };
/** מקשיב למיקרופון ומוציא קטע WAV בכל פעם שיש הפסקה בדיבור */
async function openMic(onSeg: (b64: string) => void, onLevel: (talking: boolean) => void, onRms?: (rms: number) => void): Promise<Mic> {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  ctx.resume().catch(() => {});
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { ctx.close().catch(() => {}); throw e; }
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const rate = ctx.sampleRate, blockMs = (4096 / rate) * 1000;
  let noise = 0.01, seg: Float32Array[] = [], pre: Float32Array[] = [], talkMs = 0, quietMs = 0, segMs = 0, talking = false;
  let lastSend = 0;
  const flush = () => {
    lastSend = Date.now();
    const mid = quietMs < 250 && seg.length > 0;            // נחתך תוך כדי דיבור
    if (seg.length && talkMs >= 300) onSeg(wav(seg, rate));
    const keep = mid ? Math.ceil(OVERLAP_MS / blockMs) : 0;
    seg = keep ? seg.slice(-keep) : []; talkMs = 0; quietMs = 0; segMs = blockMs * seg.length;
  };
  proc.onaudioprocess = (ev) => {
    const d = new Float32Array(ev.inputBuffer.getChannelData(0));
    let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / d.length);
    onRms?.(rms);
    const loud = rms > Math.max(0.009, noise * 2.6);
    if (!loud) noise = noise * 0.95 + rms * 0.05;           // רעש הרקע מתעדכן רק בשקט
    if (loud !== talking) { talking = loud; onLevel(loud); }
    if (!seg.length) {
      pre.push(d); if (pre.length > Math.ceil(PRE_MS / blockMs)) pre.shift();   // קצת לפני תחילת הדיבור — שלא תיחתך ההברה הראשונה
      if (!loud) return;
      seg = [...pre]; pre = []; segMs = blockMs * seg.length;
    } else seg.push(d);                                      // הכל נכנס — גם דיבור חלש שלא עבר את הסף (לא מפספסים שם שנאמר בשקט)
    segMs += blockMs;
    if (loud) { talkMs += blockMs; quietMs = 0; } else quietMs += blockMs;
    const ready = Date.now() - lastSend >= MIN_GAP_SEND;
    if ((quietMs >= GAP_MS && ready) || (segMs >= SOFT_MS && quietMs >= 150 && ready) || segMs >= HARD_MS) flush();
  };
  src.connect(proc); proc.connect(ctx.destination);
  return {
    stop(f) {
      const end = () => {
        if (f) flush();
        proc.onaudioprocess = null;
        try { src.disconnect(); proc.disconnect(); } catch {}
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
      };
      // השם האחרון נאמר לפעמים תוך כדי הלחיצה — ממשיכים לשמוע עוד רגע ורק אז שולחים
      if (f) setTimeout(end, TAIL_MS); else end();
    },
  };
}

/** אם יש מפתח Gemini — הזיהוי ב-AI (נבדק פעם אחת) */
let aiReady: Promise<boolean> | null = null;
const checkAi = (reviewId: number) => (aiReady ??= api<{ ready: boolean }>(`/api/review/${reviewId}/voice?ai=1`).then((r) => r.ready, () => { aiReady = null; return false; }));

export function useVoice({ reviewId, entries, real, vd, refresh }: {
  reviewId: number | undefined; entries: Map<string, Entry>; real: boolean; vd: VoiceData; refresh: () => void;
}) {
  const { toast, dialog } = useUi();
  const [on, setOn] = useState(false);
  const [caption, setCaption] = useState('');     // מה שנשמע עכשיו (עוד לא סופי) / מצב ההקלטה
  const [hearing, setHearing] = useState(false);  // מישהו מדבר עכשיו
  const [thinking, setThinking] = useState(false); // קטעים אצל ה-AI
  // הנפשה קטנה לכל סימון: ✓ שם (נוכח) / ✕ שם (הוסר)
  const [pops, setPops] = useState<Pop[]>([]);
  const pop = useCallback((n: string, kind: Pop['kind']) => {
    const id = Math.random();
    setPops((l) => [...l.slice(-3), { id, n, kind }]);
    setTimeout(() => setPops((l) => l.filter((x) => x.id !== id)), 1700);
  }, []);
  const [sessAt, setSessAt] = useState(0);
  // עוצמת הקול — ישר למשתנה (בלי רינדור): הקו הרץ בחלונית זז לפי הדיבור
  const setLevel = useCallback((rms: number) => { level = Math.max(level, Math.min(1, rms * 9)); }, []);
  // אחרי סיום ההקלטה: הכפתור מראה שעוד מעבדים, ובסוף ✓ לרגע
  const [done, setDone] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (thinking || on) { wasBusy.current = wasBusy.current || (thinking && !on); return; }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    if (dropped.current.has(sess.current)) return;        // בוטל ב-X — בלי ✓
    setDone(true);
    const t = setTimeout(() => setDone(false), 1400);
    return () => clearTimeout(t);
  }, [thinking, on]);
  const [mode, setMode] = useState<'ai' | 'sr'>('sr');
  const want = useRef(false);
  const noAi = useRef(false);                              // התברר שאין AI — המיקרופון של ה-AI לא נשאר פתוח
  const rec = useRef<SR | null>(null);
  const mic = useRef<Mic | null>(null);
  const busy = useRef(0);                                  // קטעים שנשלחו ל-AI ועוד לא חזרו
  const lock = useRef<{ release(): Promise<void> } | null>(null);
  const recent = useRef(new Map<string, number>());       // נגד כפילויות: אותו תלמיד שנאמר שוב תוך זמן קצר
  const sess = useRef(0);                                  // תחילת ההקלטה — התמלול מחולק להקלטות
  const latest = useRef({ entries, real, vd, refresh, reviewId });
  latest.current = { entries, real, vd, refresh, reviewId };
  const queue = useRef(Promise.resolve());                 // משפטים מטופלים לפי הסדר
  const waiting = useRef(false);                           // ה-AI עמוס — הקטעים מחכים בתור
  const [queued, setQueued] = useState(false);
  const dropped = useRef(new Set<number>());               // הקלטות שבוטלו ב-X: מה שעוד חוזר מה-AI לא מסומן
  const dropNow = useRef<() => void>(() => {});
  const marks = useRef<{ s: number; logId: number; idx: number }[]>([]);   // סימונים של כל הקלטה — לביטול ב-X

  /** משפט שזוהה: מסמן את מי שבטוח, שולח ל"לבדיקה" את השאר, ושומר בתמלול */
  const apply = useCallback(async (text: string, best: Hit[], at: number, s: number) => {
    const { entries, real, vd, refresh } = latest.current;
    const names: VName[] = [];
    let changed = false;
    const item = (heard: string, ids: string[], why: VoiceItem['why']) => vd.post({ op: 'item', heard, ids, why }).catch(() => {});
    for (const h of best) {
      // תיקון: "פלוני לא פה" — אם סומן נוכח, חוזר לסטטוס ההתחלתי
      if (h.off) {
        const e = h.kind === 'ok' ? entries.get(h.ids[0]) : undefined;
        if (!e) { names.push({ n: show(h.heard), r: 'skip' }); continue; }
        const nm = `${e.last_name} ${e.first_name}`;
        recent.current.delete(e.id);
        if (e.status !== 'נוכח') { names.push({ n: nm, r: 'skip' }); continue; }
        try {
          const r = await vd.post<{ ok: boolean }>({ op: 'unmark', studentId: e.id });
          if (r.ok) { names.push({ n: nm, r: 'off', id: e.id }); changed = true; pop(nm, 'off'); }
          else names.push({ n: nm, r: 'skip' });
        } catch { names.push({ n: nm, r: 'skip' }); }
        continue;
      }
      if (h.kind === 'ok') {
        const e = entries.get(h.ids[0]);
        if (!e) continue;
        const nm = `${e.last_name} ${e.first_name}`;
        if ((recent.current.get(e.id) || 0) > at - 15000) { names.push({ n: nm, r: 'already' }); continue; }   // נאמר שוב — מופיע בתמלול (לא נעלם בשקט)
        recent.current.set(e.id, at);
        if (columnOf(e.status) === 'נוכח') { names.push({ n: nm, r: 'already' }); continue; }
        if (!isInitial(e, real)) { await item(show(h.heard), [e.id], 'marked'); names.push({ n: nm, r: 'check' }); continue; }
        // הסימון נבדק בשרת: אם בינתיים מבצע אחר סימן אותו — לא דורסים, הולך לבדיקה
        try {
          const r = await vd.post<{ ok: boolean; prev?: string; status?: string }>({ op: 'mark', studentId: e.id });
          if (r.ok) { names.push({ n: nm, r: 'ok', id: e.id, prev: r.prev }); changed = true; pop(nm, 'ok'); }
          else if (r.status && columnOf(r.status as Status) === 'נוכח') names.push({ n: nm, r: 'already' });
          else { await item(show(h.heard), [e.id], 'marked'); names.push({ n: nm, r: 'check' }); }
        } catch { names.push({ n: nm, r: 'check' }); await item(show(h.heard), [e.id], 'marked'); }
      } else {
        // מה שנשמע לא דומה לאף תלמיד ברשימה — רק בתמלול, בלי כרטיסייה
        if (!h.ids.length) { names.push({ n: show(h.heard), r: 'none' }); continue; }
        // לא בטוח — אבל המתאים ביותר (הראשון) כבר נוכח: כנראה אמרו אותו שוב, לא שואלים על אחרים
        const top = entries.get(h.ids[0]);
        if (h.kind === 'low' && top && columnOf(top.status) === 'נוכח') { names.push({ n: `${top.last_name} ${top.first_name}`, r: 'already' }); continue; }
        const ids = h.ids.filter((id) => { const e = entries.get(id); return e && columnOf(e.status) !== 'נוכח'; });
        if (!ids.length) { names.push({ n: show(h.heard), r: 'already' }); continue; }
        await item(show(h.heard), ids, h.kind === 'amb' ? 'amb' : 'low');
        names.push({ n: show(h.heard), r: 'check' });
      }
    }
    if (changed) refresh();
    text = text.trim();
    if (!text) return;
    vd.setLog((l) => [...l, { id: -at, by: '', dev: myDev(), s, at, text, names }]);
    const r = await vd.post<{ id: number }>({ op: 'log', sess: s, text, names, dev: myDev() }).catch(() => null);
    if (r?.id) names.forEach((x, idx) => { if (x.r === 'ok') marks.current.push({ s, logId: r.id, idx }); });
    vd.load();
  }, [pop]);

  // זיהוי של הדפדפן: בוחרים את הגרסה (מתוך כמה שהזיהוי מחזיר) שהכי מתאימה לשמות ברשימה
  const handle = useCallback((alts: string[]) => {
    const at = Date.now(), s = sess.current;
    queue.current = queue.current.then(async () => {
      const ppl = people(latest.current.entries.values());
      let best: Hit[] = [], bestScore = -1, bestAlt = alts[0] || '';
      for (const a of alts) {
        const hits = parse(a, ppl);
        const sc = hits.reduce((t, h) => t + (h.kind === 'ok' ? 2 : h.kind === 'amb' ? 1 : 0.2) * h.score, 0);
        if (sc > bestScore) { best = hits; bestScore = sc; bestAlt = a; }
      }
      // "לא פה" / "תמחק" וכו' במשפט — זה תיקון: השמות בו לא נוכחים
      if (NEG.test(norm(bestAlt))) best = best.map((h) => ({ ...h, off: true }));
      await apply(bestAlt, best, at, s);
    });
    setCaption('');
  }, [apply]);

  const stop = useCallback(() => {
    want.current = false;
    setOn(false); setCaption(''); setHearing(false);
    try { rec.current?.abort(); } catch {}
    rec.current = null;
    mic.current?.stop(true); mic.current = null;           // מה שנאמר עד עכשיו עוד נשלח לזיהוי
    lock.current?.release().catch(() => {}); lock.current = null;
  }, []);

  /** X: עוצר בלי לשלוח את מה שנשאר, ומציע לבטל גם את מי שכבר סומן בהקלטה הזו */
  const cancel = useCallback(async () => {
    const s = sess.current;
    want.current = false;
    setOn(false); setCaption(''); setHearing(false);
    try { rec.current?.abort(); } catch {}
    rec.current = null;
    mic.current?.stop(false); mic.current = null;
    lock.current?.release().catch(() => {}); lock.current = null;
    dropped.current.add(s); dropNow.current(); dropNow.current = () => {};
    await queue.current;                                   // משפט שבאמצע הסימון — שיסתיים קודם
    const mine = marks.current.filter((m) => m.s === s);
    if (!mine.length) { toast('ההקלטה בוטלה', undefined, 1500); return; }
    const yes = await dialog({ title: 'ההקלטה בוטלה', body: <p>{mine.length === 1 ? <>בהקלטה הזו כבר סומן <b>תלמיד אחד</b> כנוכח. לבטל גם אותו?</> : <>בהקלטה הזו כבר סומנו <b>{mine.length}</b> נוכחים. לבטל גם אותם?</>}</p>, ok: 'לבטל את הסימונים', cancel: 'להשאיר' });
    if (!yes) return;
    const { vd, refresh } = latest.current;
    let n = 0;
    for (const m of mine) {
      try { await vd.post({ op: 'undo', logId: m.logId, idx: m.idx }); n++; } catch {}
    }
    marks.current = marks.current.filter((m) => m.s !== s);
    recent.current.clear();
    refresh(); vd.load();
    toast(n ? `בוטלו ${n} סימונים` : 'הסימונים כבר שונו — לא בוטל דבר', undefined, 2000);
  }, [dialog, toast]);

  const startSr = useCallback((C: new () => SR) => {
    setMode('sr');
    const run = () => {
      const r = new C();
      r.lang = 'he-IL'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 5;
      r.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) handle(Array.from(res, (a) => a.transcript));
          else { setCaption(res[0].transcript); level = Math.max(level, 0.45 + Math.random() * 0.45); }
        }
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('אין הרשאה למיקרופון — מאשרים בהגדרות הדפדפן'); stop(); }
        else if (e.error === 'network') setCaption('אין חיבור לזיהוי הדיבור — מנסה שוב…');
      };
      // אנדרואיד מפסיק להקשיב אחרי שתיקה — כל עוד המיקרופון דלוק, מתחילים שוב לבד
      r.onend = () => { if (want.current && rec.current === r) setTimeout(() => { if (want.current && rec.current === r) run(); }, 250); };
      rec.current = r;
      try { r.start(); } catch {}
    };
    run();
  }, [handle, stop, toast]);

  // זיהוי ב-AI: כל קטע נשלח מיד (במקביל), והתוצאות מטופלות לפי הסדר
  const startAi = useCallback(async () => {
    setMode('ai');
    const vd0 = () => latest.current.vd;
    type AiRes = { ai: boolean; text?: string; hits?: Hit[]; err?: string };
    const post = (audio: string) => vd0().post<AiRes>({ op: 'ai', audio, mime: 'audio/wav' })
      .catch(() => vd0().post<AiRes>({ op: 'ai', audio, mime: 'audio/wav' }))   // ניסיון חוזר אחד
      .catch((e) => ({ ai: false, err: errMsg(e) }) as AiRes);
    const send = (audio: string) => {
      const at = Date.now(), s = sess.current;
      busy.current++; setThinking(true);
      // כשה-AI עמוס יש תור: קטעים חדשים לא נשלחים עכשיו (שלא "ישרפו" ניסיונות) — מחכים לתורם
      const early = waiting.current ? null : post(audio);
      const gone = new Promise<null>((res) => { const prev = dropNow.current; dropNow.current = () => { prev(); res(null); }; });
      queue.current = queue.current.then(async () => {
        let r = dropped.current.has(s) ? null : await Promise.race([early ?? post(audio), gone]);
        // ה-AI עמוס — לא עוברים לזיהוי אחר: הקטע מחכה בתור ונשלח שוב (כל פעם קצת יותר מאוחר), עד 10 דקות
        let wait = 4000;
        while (r && !r.ai && !dropped.current.has(s) && Date.now() - at < 10 * 60_000) {
          if (!waiting.current) { waiting.current = true; setQueued(true); toast('ה-AI עמוס כרגע — ההקלטות נשמרות בתור ויסומנו כשיתפנה', undefined, 3500); }
          if (!(await Promise.race([new Promise((res) => setTimeout(() => res(true), wait)), gone]))) { r = null; break; }
          wait = Math.min(wait * 2, 30_000);
          r = dropped.current.has(s) ? null : await Promise.race([post(audio), gone]);
        }
        busy.current--;
        setThinking(busy.current > 0);
        if (r?.ai || busy.current === 0) { waiting.current = false; setQueued(false); }
        if (!r || dropped.current.has(s)) return;
        if (r.ai) return apply(r.text || '', r.hits || [], at, s);
        toast('ה-AI לא התפנה — חלק מההקלטה לא זוהה', undefined, 3000);
      });
    };
    try {
      mic.current = await openMic(send, (talking) => setHearing(want.current && talking), setLevel);
      if (!want.current || noAi.current) { mic.current.stop(false); mic.current = null; }
    } catch {
      toast('אין הרשאה למיקרופון — מאשרים בהגדרות הדפדפן'); stop();
    }
  }, [apply, stop, toast]);

  const start = useCallback(async () => {
    const C = getSR();
    const canRec = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    const id = latest.current.reviewId;
    want.current = true;
    sess.current = Date.now(); setSessAt(sess.current);
    setOn(true); setCaption('');
    // המסך נשאר דלוק בזמן ההקשבה
    const wl = (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
    wl?.request('screen').then((l) => { lock.current = l; }).catch(() => {});
    if (canRec && id) {
      // המיקרופון נפתח מיד (שלא יפוספס השם הראשון), והבדיקה אם ה-AI זמין רצה במקביל
      noAi.current = false;
      startAi();
      if (await checkAi(id)) return;
      noAi.current = true;
      if (!want.current) return;
      mic.current?.stop(false); mic.current = null;
      if (C) return startSr(C);
    } else if (C) return startSr(C);
    toast('הדפדפן הזה לא תומך בזיהוי דיבור. ב-Chrome באנדרואיד או ב-Safari באייפון זה עובד.');
    stop();
  }, [startAi, startSr, stop, toast]);

  useEffect(() => () => { want.current = false; try { rec.current?.abort(); } catch {} mic.current?.stop(false); }, []);
  // יוצאים מהמסך — מכבים
  useEffect(() => {
    const f = () => { if (document.hidden && want.current) stop(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [stop]);

  // ביטול מתוך התמלול: מחזיר לסטטוס הקודם (בשרת — רק אם עדיין "נוכח")
  const undo = useCallback(async (line: LogLine, idx: number) => {
    const { vd, refresh } = latest.current;
    if (line.id < 0) { toast('רגע — עוד נשמר'); return; }
    const x = line.names[idx];
    vd.setLog((l) => l.map((y) => (y.id !== line.id ? y : { ...y, names: y.names.map((z, j) => (j === idx ? { ...z, r: 'undone' as const } : z)) })));
    try { await vd.post({ op: 'undo', logId: line.id, idx }); if (x?.id) recent.current.delete(x.id); }
    catch (e) { toast(errMsg(e)); }
    refresh(); vd.load();
  }, [toast]);

  return { on, caption, mode, hearing, thinking, queued, done, pops, sessAt, log: vd.log, undo, start, stop, cancel, toggle: () => (want.current ? stop() : start()) };
}

/* ---------- כרטיסיות "לבדיקה" מהמיקרופון (בתוך חלונית הבדיקה) ---------- */

/**
 * כל מה שמחכה להכרעה מההקלטה — בכרטיסייה אחת: רשימה עם עיגולי סימון (מקובץ לפי מה שנשמע),
 * מסמנים את כל מי שבאמת פה ומאשרים פעם אחת. מי שלא סומן — יורד מהרשימה.
 */
export function VoiceCards({ vd, entries, mark }: { vd: VoiceData; entries: Map<string, Entry>; mark: (id: string, s: Status) => void }) {
  const [on, setOn] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  if (!vd.items.length) return null;
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  // כל תלמיד מופיע פעם אחת (בקבוצה הראשונה שבה נשמע)
  const seen = new Set<string>();
  const groups = vd.items.map((it) => ({ it, cands: (it.ids.map((id) => entries.get(id)).filter(Boolean) as Entry[]).filter((e) => !seen.has(e.id) && (seen.add(e.id), true)) }))
    .filter((g) => g.cands.length);
  const shown = groups.flatMap((g) => g.cands.map((e) => e.id));
  const picked = shown.filter((id) => on.has(id));
  const toggle = (id: string) => setOn((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const confirm = async () => {
    setBusy(true);
    const items = vd.items.map((it) => it.id);           // רק מה שמוצג עכשיו (מה שיגיע בינתיים — נשאר)
    picked.forEach((id) => mark(id, 'נוכח'));
    await Promise.all(items.map((id) => vd.done(id)));
    setOn(new Set()); setBusy(false);
  };
  return (
    <div className="reply wait voice-card voice-list">
      <p className="reply-t">
        <span className="sdot mic" aria-hidden="true"><MicGlyph size={13} /></span>
        <b>מההקלטה — מי מאלה נוכח?</b>
      </p>
      {groups.map(({ it, cands }) => (
        <div key={it.id} className="vl-group">
          <p className="vl-heard">
            {it.why === 'marked' ? 'מסומן כבר אחרת' : it.why === 'amb' ? 'כמה מתאימים' : 'לא בטוח'} · שמעתי &quot;{it.heard}&quot;
            <span className="reply-at">{it.by ? `${who(it.by)} · ` : ''}{hhmm(it.at)}</span>
          </p>
          {cands.map((e) => (
            <div key={e.id} className="check-row vl-row">
              <button type="button" className={'round' + (on.has(e.id) ? ' on' : '')} role="checkbox" aria-checked={on.has(e.id)} aria-label={`${e.last_name} ${e.first_name}`} disabled={busy} onClick={() => toggle(e.id)}>
                {on.has(e.id) && <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
              </button>
              <span className="grow">{e.last_name} {e.first_name}</span>
              {e.status !== NO_ANSWER && !(e.status === 'חסר' && !e.note) && <StatusTag s={e.status} />}
            </div>
          ))}
        </div>
      ))}
      <div className="vl-foot">
        <button type="button" className={'btn ' + (picked.length ? 'solid' : 'ghost') + ' vl-ok'} disabled={busy} onClick={confirm}>
          {picked.length ? `סימון ${picked.length === 1 ? 'נוכח אחד' : `${picked.length} נוכחים`}` : 'אף אחד מהם — לנקות'}
        </button>
        <p className="sub vl-note">{picked.length ? 'מי שלא סומן — יורד מהרשימה.' : 'מסמנים בעיגול את מי שנמצא, ומאשרים פעם אחת.'}</p>
      </div>
    </div>
  );
}

export function MicGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" />
    </svg>
  );
}

/* ---------- התמלול בזמן אמת ---------- */

/** בזמן ההקשבה: חלונית בתחתית עם כל מה שנאמר (כל ההקלטות, של כל המבצעים), ומה זוהה בכל משפט */
export function VoicePanel({ v, me, full }: { v: ReturnType<typeof useVoice>; me: string; full?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [v.log.length, v.caption]);
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  const mine = v.log.filter((l) => isMine(l, me));
  const marked = (full ? v.log : mine).reduce((n, l) => n + l.names.filter((x) => x.r === 'ok').length, 0);
  const key = (l: LogLine) => `${l.s}|${isMine(l, me) ? '' : `${l.dev}|${l.by}`}`;
  // כל הקלטה ברצף אחד — גם כששני מבצעים התחילו להקליט באותו רגע
  const lines = useMemo(() => [...v.log].sort((a, b) => a.s - b.s || key(a).localeCompare(key(b)) || a.at - b.at), [v.log]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className={'vpanel' + (full ? ' full' : '')} aria-label="תמלול">
      {!full && (
        <header className="vp-h">
          <span className="vp-live" aria-hidden="true" />
          <b>מקשיב</b>{v.mode === 'ai' && <span className="vp-ai" title="הזיהוי ב-AI, מתוך רשימת התלמידים">AI</span>}
          <span className="vp-n">{marked ? `${marked} סומנו נוכחים` : 'אמור שמות של תלמידים שנמצאים'}</span>
          <button type="button" className="btn vp-stop" onClick={v.stop}><MicGlyph size={16} />עצור</button>
        </header>
      )}
      <div className="vp-lines" ref={box} aria-live="polite">
        {lines.map((l, i) => (<Fragment key={l.id}>
          {(i === 0 || key(l) !== key(lines[i - 1])) && (
            <p className={'vp-sess' + (isMine(l, me) ? ' me' : '')}><MicGlyph size={13} /> {hhmm(l.s)} · {isMine(l, me) ? 'אני' : who(l.by)}</p>
          )}
          <p className="vp-line">
            <span className="vp-text">{l.text}</span>
            {l.names.map((x, j) => x.r === 'ok'
              ? <button key={j} type="button" className="vp-chip ok" onClick={() => v.undo(l, j)} aria-label={`${x.n} סומן נוכח — לחיצה לביטול`}>✓ {x.n}<span className="vp-x" aria-hidden="true">✕</span></button>
              : <span key={j} className={'vp-chip ' + x.r}>{x.r === 'check' ? '? ' : x.r === 'off' ? '✕ ' : ''}{x.n}{x.r === 'already' ? ' · כבר נוכח' : x.r === 'check' ? ' · לבדיקה' : x.r === 'undone' ? ' · בוטל' : x.r === 'off' ? ' · הוסר (לא פה)' : x.r === 'skip' ? ' · לא פה' : x.r === 'none' ? ' · לא ברשימה' : ''}</span>)}
            {!l.names.length && <span className="vp-chip none">לא זוהה שם</span>}
          </p>
        </Fragment>))}
        {v.caption && <p className="vp-line interim"><span className="vp-text">{v.caption}</span></p>}
        {!v.log.length && !v.caption && <p className="vp-empty">התמלול יופיע כאן תוך כדי דיבור.</p>}
      </div>
    </section>
  );
}
