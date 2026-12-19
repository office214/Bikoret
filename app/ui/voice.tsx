'use client';
/*
 * סימון נוכחים בקול: לוחצים על המיקרופון ואומרים שמות של תלמידים שנמצאים.
 * הדיבור הופך לטקסט בזיהוי הדיבור המובנה בדפדפן (חינם, בלי מפתח), וההתאמה לשמות נעשית כאן —
 * מול רשימת התלמידים של הביקורת הפתוחה בלבד. שום שם לא נשלח ל-AI.
 *  - התאמה ברורה לתלמיד שעוד בסטטוס ההתחלתי → מסומן "נוכח" מיד (עם ביטול).
 *  - התאמה לא ברורה (כמה מתאימים / לא בטוח) או תלמיד שכבר סומן אחרת → כרטיסייה "לבדיקה" בחלונית.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, columnOf, errMsg, NO_ANSWER, useUi, type Status } from './kit';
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

/* ---------- התמלול והכרטיסיות — בשרת, משותפים לכל מבצעי הביקורת ---------- */

export type VName = { n: string; r: 'ok' | 'check' | 'already' | 'undone'; id?: string; prev?: string };
export type LogLine = { id: number; by: string; s: number; at: number; text: string; names: VName[] };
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

export function useVoice({ reviewId, entries, real, vd, refresh }: {
  reviewId: number | undefined; entries: Map<string, Entry>; real: boolean; vd: VoiceData; refresh: () => void;
}) {
  const { toast } = useUi();
  const [on, setOn] = useState(false);
  const [caption, setCaption] = useState('');     // מה שנשמע עכשיו (עוד לא סופי)
  const want = useRef(false);
  const rec = useRef<SR | null>(null);
  const lock = useRef<{ release(): Promise<void> } | null>(null);
  const recent = useRef(new Map<string, number>());       // נגד כפילויות: אותו תלמיד שנאמר שוב תוך זמן קצר
  const sess = useRef(0);                                  // תחילת ההקלטה — התמלול מחולק להקלטות
  const latest = useRef({ entries, real, vd, refresh, reviewId });
  latest.current = { entries, real, vd, refresh, reviewId };
  const queue = useRef(Promise.resolve());                 // משפטים מטופלים לפי הסדר

  const handle = useCallback((alts: string[]) => {
    const at = Date.now(), s = sess.current;
    queue.current = queue.current.then(async () => {
      const { entries, real, vd, refresh } = latest.current;
      const ppl = people(entries.values());
      // בוחרים את הגרסה (מתוך כמה שהזיהוי מחזיר) שהכי מתאימה לשמות ברשימה
      let best: Hit[] = [], bestScore = -1, bestAlt = alts[0] || '';
      for (const a of alts) {
        const hits = parse(a, ppl);
        const sc = hits.reduce((t, h) => t + (h.kind === 'ok' ? 2 : h.kind === 'amb' ? 1 : 0.2) * h.score, 0);
        if (sc > bestScore) { best = hits; bestScore = sc; bestAlt = a; }
      }
      const names: VName[] = [];
      let changed = false;
      const item = (heard: string, ids: string[], why: VoiceItem['why']) => vd.post({ op: 'item', heard, ids, why }).catch(() => {});
      for (const h of best) {
        if (h.kind === 'ok') {
          const e = entries.get(h.ids[0]);
          if (!e) continue;
          const nm = `${e.last_name} ${e.first_name}`;
          if ((recent.current.get(e.id) || 0) > at - 15000) continue;
          recent.current.set(e.id, at);
          if (columnOf(e.status) === 'נוכח') { names.push({ n: nm, r: 'already' }); continue; }
          if (!isInitial(e, real)) { await item(show(h.heard), [e.id], 'marked'); names.push({ n: nm, r: 'check' }); continue; }
          // הסימון נבדק בשרת: אם בינתיים מבצע אחר סימן אותו — לא דורסים, הולך לבדיקה
          try {
            const r = await vd.post<{ ok: boolean; prev?: string; status?: string }>({ op: 'mark', studentId: e.id });
            if (r.ok) { names.push({ n: nm, r: 'ok', id: e.id, prev: r.prev }); changed = true; }
            else if (r.status && columnOf(r.status as Status) === 'נוכח') names.push({ n: nm, r: 'already' });
            else { await item(show(h.heard), [e.id], 'marked'); names.push({ n: nm, r: 'check' }); }
          } catch { names.push({ n: nm, r: 'check' }); await item(show(h.heard), [e.id], 'marked'); }
        } else {
          const ids = h.ids.filter((id) => { const e = entries.get(id); return e && columnOf(e.status) !== 'נוכח'; });
          if (!ids.length) continue;
          await item(show(h.heard), ids, h.kind === 'amb' ? 'amb' : 'low');
          names.push({ n: show(h.heard), r: 'check' });
        }
      }
      if (changed) refresh();
      // בתמלול — הגרסה שנבחרה; מוצג מיד, ונשמר בשרת
      const text = bestAlt.trim();
      if (!text) return;
      vd.setLog((l) => [...l, { id: -at, by: '', s, at, text, names }]);
      await vd.post({ op: 'log', sess: s, text, names }).catch(() => {});
      vd.load();
    });
    setCaption('');
  }, []);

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

  return { on, caption, log: vd.log, undo, start, stop, toggle: () => (want.current ? stop() : start()) };
}

/* ---------- כרטיסיות "לבדיקה" מהמיקרופון (בתוך חלונית הבדיקה) ---------- */

export function VoiceCards({ vd, entries, mark }: { vd: VoiceData; entries: Map<string, Entry>; mark: (id: string, s: Status) => void }) {
  if (!vd.items.length) return null;
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      {vd.items.map((it) => {
        const cands = it.ids.map((id) => entries.get(id)).filter(Boolean) as Entry[];
        const one = cands[0];
        return (
          <div key={it.id} className="reply wait voice-card">
            <p className="reply-t">
              <span className="sdot mic" aria-hidden="true"><MicGlyph size={13} /></span>
              <b>שמעתי: &quot;{it.heard}&quot;</b>
              <span className="reply-at">{it.by ? `${it.by} · ` : ''}{hhmm(it.at)}</span>
            </p>
            <p className="reply-text">
              {it.why === 'marked' && one ? <>{one.last_name} {one.first_name} מסומן כרגע <b>{one.status}</b>. לסמן נוכח?</>
                : it.why === 'amb' ? 'כמה תלמידים מתאימים — מי מהם?' : 'לא בטוח שזיהיתי נכון — התכוונת ל:'}
            </p>
            <div className="voice-a">
              {cands.map((e) => (
                <button key={e.id} type="button" className="btn voice-pick" onClick={() => { mark(e.id, 'נוכח'); vd.done(it.id); }}>
                  {it.why === 'marked' ? 'סמן נוכח' : `${e.last_name} ${e.first_name}`}
                  {it.why !== 'marked' && e.status !== NO_ANSWER && !(e.status === 'חסר' && !e.note) ? <small> · {e.status}</small> : null}
                </button>
              ))}
              <button type="button" className="btn ghost rep-skip" onClick={() => vd.done(it.id)}>התעלם</button>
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

/** בזמן ההקשבה: חלונית בתחתית עם כל מה שנאמר (כל ההקלטות, של כל המבצעים), ומה זוהה בכל משפט */
export function VoicePanel({ v, me, full }: { v: ReturnType<typeof useVoice>; me: string; full?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [v.log.length, v.caption]);
  const hhmm = (t: number) => new Date(t).toLocaleTimeString('he-IL', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' });
  const mine = v.log.filter((l) => !l.by || l.by === me);
  const marked = (full ? v.log : mine).reduce((n, l) => n + l.names.filter((x) => x.r === 'ok').length, 0);
  const key = (l: LogLine) => `${l.s}|${l.by || me}`;
  // כל הקלטה ברצף אחד — גם כששני מבצעים התחילו להקליט באותו רגע
  const lines = useMemo(() => [...v.log].sort((a, b) => a.s - b.s || key(a).localeCompare(key(b)) || a.at - b.at), [v.log]); // eslint-disable-line react-hooks/exhaustive-deps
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
        {lines.map((l, i) => (<Fragment key={l.id}>
          {(i === 0 || key(l) !== key(lines[i - 1])) && (
            <p className="vp-sess"><MicGlyph size={13} /> {hhmm(l.s)}{l.by && l.by !== me ? ` · ${l.by}` : ''}</p>
          )}
          <p className="vp-line">
            <span className="vp-text">{l.text}</span>
            {l.names.map((x, j) => x.r === 'ok'
              ? <button key={j} type="button" className="vp-chip ok" onClick={() => v.undo(l, j)} aria-label={`${x.n} סומן נוכח — לחיצה לביטול`}>✓ {x.n}<span className="vp-x" aria-hidden="true">✕</span></button>
              : <span key={j} className={'vp-chip ' + x.r}>{x.r === 'check' ? '? ' : ''}{x.n}{x.r === 'already' ? ' · כבר נוכח' : x.r === 'check' ? ' · לבדיקה' : x.r === 'undone' ? ' · בוטל' : ''}</span>)}
            {!l.names.length && <span className="vp-chip none">לא זוהה שם</span>}
          </p>
        </Fragment>))}
        {v.caption && <p className="vp-line interim"><span className="vp-text">{v.caption}</span></p>}
        {!v.log.length && !v.caption && <p className="vp-empty">התמלול יופיע כאן תוך כדי דיבור.</p>}
      </div>
    </section>
  );
}
