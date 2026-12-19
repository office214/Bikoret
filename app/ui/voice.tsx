'use client';
/*
 * סימון נוכחים בקול: לוחצים על המיקרופון ואומרים שמות של תלמידים שנמצאים.
 * הדיבור הופך לטקסט בזיהוי הדיבור המובנה בדפדפן (חינם, בלי מפתח), וההתאמה לשמות נעשית כאן —
 * מול רשימת התלמידים של הביקורת הפתוחה בלבד. שום שם לא נשלח ל-AI.
 *  - התאמה ברורה לתלמיד שעוד בסטטוס ההתחלתי → מסומן "נוכח" מיד (עם ביטול).
 *  - התאמה לא ברורה (כמה מתאימים / לא בטוח) או תלמיד שכבר סומן אחרת → כרטיסייה "לבדיקה" בחלונית.
 */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { columnOf, NO_ANSWER, useUi, type Status } from './kit';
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
export type Hit = { kind: 'ok' | 'amb' | 'low'; ids: string[]; heard: string; score: number };

const STOP = new Set(['גם', 'ו', 'את', 'של', 'פה', 'כאן', 'נוכח', 'נוכחים', 'הנה', 'עוד', 'אחד', 'ואז', 'כן', 'לא', 'יש', 'זה', 'הוא', 'ה']);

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

/* ---------- מה נשאר לבדיקה ---------- */

export type VoiceItem = { key: string; at: number; heard: string; ids: string[]; why: 'amb' | 'low' | 'marked' };

/** הסטטוס ההתחלתי: בפנימית "לא ענה", באמת "חסר" בלי הערה */
export const isInitial = (e: Entry, real: boolean) => (real ? e.status === 'חסר' && !e.note : e.status === NO_ANSWER);

export function useVoiceItems(reviewId: number | undefined) {
  const k = reviewId ? `bk_voice_${reviewId}` : '';
  // התמלול והכרטיסיות נשמרים בטלפון עד סגירת הביקורת: כשנפתחת ביקורת אחרת — של הקודמות נמחק
  useEffect(() => {
    if (!reviewId) return;
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i) || '';
        const m = key.match(/^bk_voice(?:log)?_(\d+)$/);
        if (m && Number(m[1]) !== reviewId) localStorage.removeItem(key);
      }
    } catch {}
  }, [reviewId]);
  const [items, setItems] = useState<VoiceItem[]>([]);
  useEffect(() => {
    if (!k) { setItems([]); return; }
    try { setItems(JSON.parse(localStorage.getItem(k) || '[]')); } catch { setItems([]); }
  }, [k]);
  const save = useCallback((f: (l: VoiceItem[]) => VoiceItem[]) => setItems((l) => {
    const n = f(l);
    try { if (k) localStorage.setItem(k, JSON.stringify(n)); } catch {}
    return n;
  }), [k]);
  const add = useCallback((it: VoiceItem) => save((l) => (l.some((x) => x.why === it.why && x.ids.join() === it.ids.join()) ? l : [...l, it])), [save]);
  const remove = useCallback((key: string) => save((l) => l.filter((x) => x.key !== key)), [save]);
  return { items, add, remove };
}
export type VoiceItems = ReturnType<typeof useVoiceItems>;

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

export type LogLine = { at: number; s?: number; text: string; names: { n: string; r: 'ok' | 'check' | 'already' | 'undone'; id?: string; prev?: Status }[] };

export function useVoice({ reviewId, entries, real, mark, vi }: {
  reviewId: number | undefined; entries: Map<string, Entry>; real: boolean; mark: (id: string, s: Status) => void; vi: VoiceItems;
}) {
  const { toast } = useUi();
  const [on, setOn] = useState(false);
  const [caption, setCaption] = useState('');     // מה שנשמע עכשיו (עוד לא סופי)
  // התמלול: כל משפט שנשמע, ואילו שמות זוהו בו — נשמר לביקורת הזו
  const lk = reviewId ? `bk_voicelog_${reviewId}` : '';
  const [log, setLog] = useState<LogLine[]>([]);
  useEffect(() => { try { setLog(lk ? JSON.parse(localStorage.getItem(lk) || '[]') : []); } catch { setLog([]); } }, [lk]);
  const addLog = useCallback((l: LogLine) => setLog((cur) => {
    const n = [...cur, l].slice(-200);
    try { if (lk) localStorage.setItem(lk, JSON.stringify(n)); } catch {}
    return n;
  }), [lk]);
  const want = useRef(false);
  const rec = useRef<SR | null>(null);
  const lock = useRef<{ release(): Promise<void> } | null>(null);
  const recent = useRef(new Map<string, number>());       // נגד כפילויות: אותו תלמיד שנאמר שוב תוך זמן קצר
  const bestAlt = useRef('');
  const sess = useRef(0);            // מתי התחילה ההקלטה הנוכחית — התמלול מחולק להקלטות
  const latest = useRef({ entries, real, mark, vi });
  latest.current = { entries, real, mark, vi };

  const handle = useCallback((alts: string[]) => {
    const { entries, real, mark, vi } = latest.current;
    const ppl = people(entries.values());
    // בוחרים את הגרסה (מתוך כמה אפשרויות שהזיהוי מחזיר) שהכי מתאימה לשמות ברשימה
    let best: Hit[] = [], bestScore = -1;
    bestAlt.current = '';
    for (const a of alts) {
      const hits = parse(a, ppl);
      const s = hits.reduce((t, h) => t + (h.kind === 'ok' ? 2 : h.kind === 'amb' ? 1 : 0.2) * h.score, 0);
      if (s > bestScore) { best = hits; bestScore = s; bestAlt.current = a; }
    }
    const names: LogLine['names'] = [];
    const now = Date.now();
    for (const h of best) {
      if (h.kind === 'ok') {
        const e = entries.get(h.ids[0]);
        if (!e) continue;
        const nm = `${e.last_name} ${e.first_name}`;
        if ((recent.current.get(e.id) || 0) > now - 15000) continue;
        recent.current.set(e.id, now);
        if (columnOf(e.status) === 'נוכח') { names.push({ n: nm, r: 'already' }); continue; }
        if (isInitial(e, real)) {
          const prev = e.status;
          mark(e.id, 'נוכח');
          names.push({ n: nm, r: 'ok', id: e.id, prev });
        } else {
          vi.add({ key: `${now}-${e.id}`, at: now, heard: show(h.heard), ids: [e.id], why: 'marked' });
          names.push({ n: nm, r: 'check' });
        }
      } else {
        const ids = h.ids.filter((id) => { const e = entries.get(id); return e && columnOf(e.status) !== 'נוכח'; });
        if (!ids.length) continue;
        vi.add({ key: `${now}-${h.heard}`, at: now, heard: show(h.heard), ids, why: h.kind === 'amb' ? 'amb' : 'low' });
        names.push({ n: show(h.heard), r: 'check' });
      }
    }
    // בתמלול — הגרסה שנבחרה (זו שהכי מתאימה לשמות)
    addLog({ at: now, s: sess.current, text: (bestAlt.current || alts[0]).trim(), names });
    setCaption('');
  }, [toast, addLog]);

  const stop = useCallback(() => {
    want.current = false;
    setOn(false); setCaption('');
    try { rec.current?.abort(); } catch {}
    rec.current = null;
    lock.current?.release().catch(() => {}); lock.current = null;
  }, []);

  const start = useCallback(() => {
    const C = getSR();
    if (!C) { toast('הדפדפן הזה לא תומך בזיהוי דיבור. ב-Chrome באנדרואיד או ב-Safari באייפון זה עובד.'); return; }
    want.current = true;
    sess.current = Date.now();
    setOn(true); setCaption('');
    const run = () => {
      const r = new C();
      r.lang = 'he-IL'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 5;
      r.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) handle(Array.from(res, (a) => a.transcript));
          else setCaption(res[0].transcript);
        }
      };
      r.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('אין הרשאה למיקרופון — מאשרים בהגדרות הדפדפן'); stop(); }
        else if (e.error === 'network') setCaption('אין חיבור לזיהוי הדיבור — מנסה שוב…');
      };
      // אנדרואיד מפסיק להקשיב אחרי שתיקה — כל עוד המיקרופון דלוק, מתחילים שוב לבד
      r.onend = () => { if (want.current) setTimeout(() => { if (want.current) run(); }, 250); };
      rec.current = r;
      try { r.start(); } catch {}
    };
    run();
    // המסך נשאר דלוק בזמן ההקשבה
    const wl = (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock;
    wl?.request('screen').then((l) => { lock.current = l; }).catch(() => {});
  }, [handle, stop, toast]);

  useEffect(() => () => { want.current = false; try { rec.current?.abort(); } catch {} }, []);
  // יוצאים מהמסך — מכבים
  useEffect(() => {
    const f = () => { if (document.hidden && want.current) stop(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [stop]);

  // ביטול מתוך התמלול: לחיצה על שם שסומן מחזירה אותו לסטטוס הקודם
  const undo = useCallback((li: number, ni: number) => setLog((cur) => {
    const x = cur[li]?.names[ni];
    if (!x || x.r !== 'ok' || !x.id || !x.prev) return cur;
    latest.current.mark(x.id, x.prev);
    recent.current.delete(x.id);
    const n = cur.map((l, i) => (i !== li ? l : { ...l, names: l.names.map((y, j) => (j === ni ? { ...y, r: 'undone' as const } : y)) }));
    try { if (lk) localStorage.setItem(lk, JSON.stringify(n)); } catch {}
    return n;
  }), [lk]);
  const clearLog = useCallback(() => { setLog([]); try { if (lk) localStorage.removeItem(lk); } catch {} }, [lk]);
  return { on, caption, log, clearLog, undo, start, stop, toggle: () => (want.current ? stop() : start()) };
}

/* ---------- כרטיסיות "לבדיקה" מהמיקרופון (בתוך חלונית הבדיקה) ---------- */

export function VoiceCards({ vi, entries, mark }: { vi: VoiceItems; entries: Map<string, Entry>; mark: (id: string, s: Status) => void }) {
  if (!vi.items.length) return null;
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      {vi.items.map((it) => {
        const cands = it.ids.map((id) => entries.get(id)).filter(Boolean) as Entry[];
        const one = cands[0];
        return (
          <div key={it.key} className="reply wait voice-card">
            <p className="reply-t">
              <span className="sdot mic" aria-hidden="true"><MicGlyph size={13} /></span>
              <b>שמעתי: &quot;{it.heard}&quot;</b>
              <span className="reply-at">{hhmm(it.at)}</span>
            </p>
            <p className="reply-text">
              {it.why === 'marked' && one ? <>{one.last_name} {one.first_name} מסומן כרגע <b>{one.status}</b>. לסמן נוכח?</>
                : it.why === 'amb' ? 'כמה תלמידים מתאימים — מי מהם?' : 'לא בטוח שזיהיתי נכון — התכוונת ל:'}
            </p>
            <div className="voice-a">
              {cands.map((e) => (
                <button key={e.id} type="button" className="btn voice-pick" onClick={() => { mark(e.id, 'נוכח'); vi.remove(it.key); }}>
                  {it.why === 'marked' ? 'סמן נוכח' : `${e.last_name} ${e.first_name}`}
                  {it.why !== 'marked' && e.status !== 'לא ענה' && !(e.status === 'חסר' && !e.note) ? <small> · {e.status}</small> : null}
                </button>
              ))}
              <button type="button" className="btn ghost rep-skip" onClick={() => vi.remove(it.key)}>התעלם</button>
            </div>
          </div>
        );
      })}
    </>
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

/** בזמן ההקשבה: חלונית בתחתית עם כל מה שנאמר, ומה זוהה בכל משפט — רואים על מי כבר עברת */
export function VoicePanel({ v, full }: { v: ReturnType<typeof useVoice>; full?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [v.log.length, v.caption]);
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  const marked = v.log.reduce((n, l) => n + l.names.filter((x) => x.r === 'ok').length, 0);
  return (
    <section className={'vpanel' + (full ? ' full' : '')} aria-label="תמלול">
      {!full && (
        <header className="vp-h">
          <span className="vp-live" aria-hidden="true" />
          <b>מקשיב</b>
          <span className="vp-n">{marked ? `${marked} סומנו נוכחים` : 'אמור שמות של תלמידים שנמצאים'}</span>
          <button type="button" className="btn vp-stop" onClick={v.stop}><MicGlyph size={16} />עצור</button>
        </header>
      )}
      <div className="vp-lines" ref={box} aria-live="polite">
        {v.log.map((l, i) => (<Fragment key={i}>
          {(i === 0 || l.s !== v.log[i - 1].s) && (
            <p className="vp-sess">הקלטה {v.log.slice(0, i + 1).filter((x, j) => j === 0 || x.s !== v.log[j - 1].s).length} · {hhmm(l.s || l.at)}</p>
          )}
          <p className="vp-line">
            <span className="vp-at">{hhmm(l.at)}</span>
            <span className="vp-text">{l.text}</span>
            {l.names.map((x, j) => x.r === 'ok'
              ? <button key={j} type="button" className="vp-chip ok" onClick={() => v.undo(i, j)} aria-label={`${x.n} סומן נוכח — לחיצה לביטול`}>✓ {x.n}<span className="vp-x" aria-hidden="true">✕</span></button>
              : <span key={j} className={'vp-chip ' + x.r}>{x.r === 'undone' ? '' : x.r === 'already' ? '' : '? '}{x.n}{x.r === 'already' ? ' · כבר נוכח' : x.r === 'check' ? ' · לבדיקה' : x.r === 'undone' ? ' · בוטל' : ''}</span>)}
          </p>
        </Fragment>))}
        {v.caption && <p className="vp-line interim"><span className="vp-text">{v.caption}</span></p>}
        {!v.log.length && !v.caption && <p className="vp-empty">התמלול יופיע כאן תוך כדי דיבור.</p>}
      </div>
    </section>
  );
}
