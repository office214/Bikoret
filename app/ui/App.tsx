'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, AsyncButton, columnOf, errMsg, Icon, ISHPUZ, MILUIM, NO_ANSWER, PRESENT_SUBS, WEDDING, STATUSES, UiProvider, useUi, Warn, type Status } from './kit';
import { AdminView, HistoryView, PrintView } from './views';
import { useSms } from './useSms';
import { typeLabel } from './kit';
import { LockGate } from './lock';
import { useSoftOverscroll } from './overscroll';
import { RepliesBar, SendDot } from './replies';
import { RequestsBar } from './requests';

type User = { email: string; name: string; admin: boolean };
export type Review = { id: number; number: number | null; session: string; type: string; date_heb: string; time: string };
export type Entry = { id: string; last_name: string; first_name: string; status: Status; note?: string; updated_by?: string };
/** עדכון מהחמ"ל של ביקורת אמת: מי מתקשר / מה התלמיד אמר */
export type HamalCall = { id: string; by: string; state: string; note: string; ago: number; busy: boolean };
const HAMAL_LABEL: Record<string, string> = { calling: 'התקשר אליו', coming: 'בדרך / תכף מגיע', noanswer: 'לא ענה לטלפון', bishuv: 'בישוב, לא מגיע', away: 'מחוץ לישוב', other: '' };
/** ביקורת אמת: רק נוכח / חסר / נרשם */
const REAL_COLS: readonly Status[] = ['נוכח', 'חסר', 'נרשם'];
export const isReal = (r: { type: string } | null | undefined) => !!r?.type.startsWith('חיצונית');

/** סימון שהגיע מתשובת SMS של התלמיד (lib/inbound.ts) */
const AUTO_BY = 'תשובת SMS';
/** כמה זמן שורה שסומנה מ-SMS מהבהבת בצהוב לפני שהיא מתנהגת כמו כל סימון (ונעלמת אם לא בסינון) */
export const INCOMING_MS = 2600;
type Tab = 'review' | 'history' | 'print' | 'admin';

export default function App({ user }: { user: User }) {
  return <LockGate><UiProvider><Shell user={user} /></UiProvider></LockGate>;
}

/* ---------- סנכרון הביקורת הפתוחה ---------- */

function useReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [entries, setEntries] = useState<Map<string, Entry>>(new Map());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const [loaded, setLoaded] = useState(false);
  const [smsTest, setSmsTest] = useState(false);
  const [session, setSession] = useState('');
  const [groupText, setGroupText] = useState('');
  const [hamal, setHamal] = useState<ReadonlyMap<string, HamalCall>>(new Map());
  const [sync, setSync] = useState<{ text: string; err?: boolean }>({ text: 'טוען…' });
  const pending = useRef(new Map<string, Status>());
  // תלמידים שסומנו עכשיו מתשובת SMS (מזהה ← מתי) — השורה שלהם מהבהבת
  const [incoming, setIncoming] = useState<ReadonlyMap<string, number>>(new Map());
  const since = useRef<string>('');
  const reviewId = useRef<number | null>(null);
  const inflight = useRef(false);
  const noteSaving = useRef(0);

  const load = useCallback(async (full = false) => {
    const q = !full && since.current && reviewId.current ? `?since=${encodeURIComponent(since.current)}` : '';
    const r = await api<{ review: Review | null; entries: Entry[]; full: boolean; now: string; smsTest: boolean; session: string; groupText?: string; hamal?: HamalCall[] }>(`/api/review${q}`);
    since.current = r.now;
    setSmsTest(r.smsTest);
    setSession(r.session);
    setGroupText(r.groupText || '');
    setHamal((prev) => {
      const list = r.hamal || [];
      // אותו תוכן — אותו אובייקט, כדי שהשורות לא יתרנדרו סתם
      if (list.length === prev.size && list.every((h) => { const o = prev.get(h.id); return o && o.state === h.state && o.note === h.note && o.by === h.by && o.busy === h.busy && Math.round(o.ago / 60) === Math.round(h.ago / 60); })) return prev;
      return new Map(list.map((h) => [h.id, h]));
    });
    if ((r.review?.id ?? null) !== reviewId.current && !r.full) return load(true);
    reviewId.current = r.review?.id ?? null;
    setReview(r.review);
    // סימון חדש מתשובת SMS (לא בטעינה הראשונה, ולא כשיש סימון שלי שממתין) — נבדק מול מה שמוצג עכשיו
    const shown = entriesRef.current;
    const arrived = shown.size ? r.entries.filter((e) => {
      const old = shown.get(e.id);
      return !pending.current.has(e.id) && old && old.status !== e.status && e.updated_by === AUTO_BY;
    }).map((e) => e.id) : [];
    setEntries((prev) => {
      const next = r.full ? new Map<string, Entry>() : new Map(prev);
      for (const e of r.entries) {
        const p = pending.current.get(e.id);
        next.set(e.id, { id: e.id, last_name: e.last_name, first_name: e.first_name, status: p ?? e.status, note: (p ?? e.status) === 'חסר' ? e.note || '' : '', updated_by: e.updated_by });
      }
      return next;
    });
    if (arrived.length) {
      const now = Date.now();
      setIncoming((m) => { const n = new Map(m); arrived.forEach((id) => n.set(id, now)); return n; });
      setTimeout(() => setIncoming((m) => { const n = new Map(m); arrived.forEach((id) => { if (n.get(id) === now) n.delete(id); }); return n; }), INCOMING_MS);
    }
    setLoaded(true);
  }, []);

  // שליחת הסימונים שממתינים — כל סימון נשמר בנפרד, עם ניסיון חוזר אוטומטי
  const flush = useCallback(async () => {
    if (inflight.current || !reviewId.current) return;
    inflight.current = true;
    try {
      while (pending.current.size) {
        setSync({ text: 'שומר…' });
        const batch = [...pending.current.entries()];
        const results = await Promise.allSettled(batch.map(([id, status]) =>
          api(`/api/review/${reviewId.current}/mark`, { body: { studentId: id, status } })));
        let failed = false;
        results.forEach((res, i) => {
          const [id, status] = batch[i];
          if (res.status === 'fulfilled' || (res.reason as { status?: number })?.status === 409 || (res.reason as { status?: number })?.status === 400) {
            if (pending.current.get(id) === status) pending.current.delete(id);
          } else failed = true;
        });
        if (failed) {
          setSync({ text: 'לא נשמר — מנסה שוב', err: true });
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
      setSync({ text: 'נשמר' });
    } finally {
      inflight.current = false;
    }
  }, []);

  const mark = useCallback((id: string, status: Status) => {
    pending.current.set(id, status);
    setIncoming((m) => { if (!m.has(id)) return m; const n = new Map(m); n.delete(id); return n; }); // סימנתי בעצמי — מפסיק להבהב
    setEntries((prev) => {
      const e = prev.get(id);
      if (!e) return prev;
      const next = new Map(prev);
      next.set(id, { ...e, status, note: status === 'חסר' ? e.note : '' });
      return next;
    });
    void flush();
  }, [flush]);

  /** "חסר" עם הערה — נשמר מיד (גם הסטטוס) */
  const setNote = useCallback(async (id: string, note: string) => {
    if (!reviewId.current) return;
    setEntries((prev) => {
      const e = prev.get(id);
      if (!e) return prev;
      const next = new Map(prev);
      next.set(id, { ...e, status: 'חסר', note: note.trim() });
      return next;
    });
    await waitIdle();
    setSync({ text: 'שומר…' });
    noteSaving.current++;
    try {
      await api(`/api/review/${reviewId.current}/mark`, { body: { studentId: id, note } });
      setSync({ text: 'נשמר' });
    } catch (err) {
      setSync({ text: errMsg(err), err: true });
      throw err;
    } finally {
      noteSaving.current--;
    }
  }, []);

  // מחכים שהסימונים שבתור יישלחו, כדי שההערה לא תידרס על ידי סימון ישן
  const waitIdle = async () => { while (inflight.current) await new Promise((r) => setTimeout(r, 100)); };

  const markAll = useCallback(async (ids: string[], status: Status) => {
    if (!reviewId.current) return;
    setEntries((prev) => {
      const next = new Map(prev);
      ids.forEach((id) => { const e = next.get(id); if (e) next.set(id, { ...e, status }); });
      return next;
    });
    setSync({ text: 'שומר…' });
    await api(`/api/review/${reviewId.current}/mark`, { body: { ids, status } });
    setSync({ text: 'נשמר' });
  }, []);

  useEffect(() => {
    load(true).then(() => setSync({ text: 'מעודכן' })).catch((e) => setSync({ text: errMsg(e), err: true }));
    // רענון כל 4 שניות — רואים סימונים של מבקרים אחרים כמעט מיד
    const t = setInterval(() => {
      if (document.hidden || pending.current.size || inflight.current || noteSaving.current) return;
      load().catch(() => setSync({ text: 'אין חיבור', err: true }));
    }, 4000);
    const full = setInterval(() => { if (!document.hidden && !pending.current.size) load(true).catch(() => {}); }, 60000);
    const onVis = () => { if (!document.hidden) load().catch(() => {}); };
    document.addEventListener('visibilitychange', onVis);
    const onUnload = (e: BeforeUnloadEvent) => { if (pending.current.size || noteSaving.current) e.preventDefault(); };
    window.addEventListener('beforeunload', onUnload);
    return () => { clearInterval(t); clearInterval(full); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('beforeunload', onUnload); };
  }, [load]);

  const waitSaved = useCallback(async () => {
    await flush();
    while (pending.current.size || inflight.current) await new Promise((r) => setTimeout(r, 200));
  }, [flush]);

  return { review, entries, loaded, sync, smsTest, session, groupText, hamal, mark, markAll, setNote, reload: () => load(true), waitSaved, incoming };
}
export type ReviewState = ReturnType<typeof useReview>;

/* ---------- מעטפת ---------- */

function Shell({ user }: { user: User }) {
  const rv = useReview();
  const [tab, setTab] = useState<Tab>('review');
  // סינון תצוגה בלבד: אפשר לבחור כמה סטטוסים יחד; ריק = כולם
  // נשמר במכשיר כדי שיישאר אחרי רענון (הרשימה מוצגת רק בדפדפן, אחרי בדיקת הנעילה — אז אפשר לקרוא כאן)
  const [filter, setFilter] = useState<ReadonlySet<Status>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('bk_filter') || '[]');
      if (Array.isArray(saved)) return new Set(saved.filter((x): x is Status => (STATUSES as readonly string[]).includes(x)));
    } catch {}
    return new Set();
  });
  const toggleFilter = useCallback((s: Status) => setFilter((f) => {
    const n = new Set(f);
    if (n.has(s)) n.delete(s); else n.add(s);
    return n;
  }), []);
  const clearFilter = useCallback(() => setFilter(new Set()), []);
  useEffect(() => {
    try { localStorage.setItem('bk_filter', JSON.stringify([...filter])); } catch {}
  }, [filter]);
  const [query, setQuery] = useState('');
  const { toast } = useUi();

  const [focusReq, setFocusReq] = useState<number | undefined>();
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('tab') === 'admin') setTab('admin');
    if (p.get('req')) setFocusReq(Number(p.get('req'))); // נפתח מהתראה על בקשה של ראש הישיבה
    if (p.get('connected')) toast('מסד התלמידים חובר בהצלחה');
    if (p.size) window.history.replaceState(null, '', '/');
  }, [toast]);

  const list = useMemo(() => [...rv.entries.values()], [rv.entries]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: list.length };
    STATUSES.forEach((s) => (c[s] = 0));
    PRESENT_SUBS.forEach((s) => (c[s] = 0));
    list.forEach((e) => { c[columnOf(e.status)]++; if (PRESENT_SUBS.includes(e.status)) c[e.status]++; }); // מילואים / אשפוז נספרים גם בתוך "נוכח"
    return c;
  }, [list]);

  const go = (t: Tab) => { setTab(t); window.scrollTo(0, 0); if (t === 'review') rv.reload().catch(() => {}); };

  const cycleSize = () => {
    const sizes = ['normal', 'large', 'xlarge'];
    const cur = document.documentElement.getAttribute('data-size') || 'normal';
    const next = sizes[(sizes.indexOf(cur) + 1) % 3];
    document.documentElement.setAttribute('data-size', next);
    try { localStorage.setItem('bk_size', next); } catch {}
    toast('גודל גופן: ' + ({ normal: 'רגיל', large: 'גדול', xlarge: 'גדול מאוד' } as Record<string, string>)[next]);
  };
  const toggleTheme = () => {
    const root = document.documentElement;
    const dark = root.getAttribute('data-theme') === 'dark' || (!root.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
    root.setAttribute('data-theme', dark ? 'light' : 'dark');
    try { localStorage.setItem('bk_theme', dark ? 'light' : 'dark'); } catch {}
  };

  const r = rv.review;
  const cols = isReal(r) ? REAL_COLS : STATUSES;
  // סינון שנשמר עם סטטוס שלא קיים בביקורת הזאת (למשל "לא ענה" בביקורת אמת) — לא מסתיר את כולם
  const shown = useMemo<ReadonlySet<Status>>(() => { const f = [...filter].filter((x) => cols.includes(x)); return f.length === filter.size ? filter : new Set(f); }, [filter, cols]);
  useSoftOverscroll();
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--hdr', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="app">
      <header className="top" ref={headerRef}>
        <div className="bar">
          <div className="grow">
            <h1>{r ? `${typeLabel(r.type)} · ${r.session}` : 'ביקורת נוכחות'}</h1>
            <div className="meta">{r ? [r.date_heb, r.time].filter(Boolean).join(' · ') : user.name}</div>
          </div>
          <span className={'sync' + (rv.sync.err ? ' err' : '')} role="status" aria-live="polite">{rv.sync.text}</span>
          <button className="ibtn" onClick={cycleSize} aria-label="שינוי גודל גופן">א+</button>
          <button className="ibtn" onClick={toggleTheme} aria-label="מעבר בין מצב כהה למצב בהיר"><Icon name="moon" /></button>
        </div>
        {tab === 'review' && r && (
          <div className="tools">
            <AttendanceTrack reviewId={r.id} present={counts['נוכח'] + counts['בישוב']} total={counts.all} loaded={rv.loaded} />
            <div className="row2">
              <label className="sr-only" htmlFor="search">חיפוש תלמיד</label>
              <input id="search" className="search" type="search" placeholder="חיפוש תלמיד" autoComplete="off" enterKeyHint="search"
                value={query} onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
              {!isReal(r) && <NoAnswerButton rv={rv} count={counts[NO_ANSWER]} />}
            </div>
          </div>
        )}
        {tab === 'review' && r && (
          // כפתורי הסינון (עם הכמות בכל סטטוס) — כל כפתור בדיוק מעל עמודת הסטטוס שלו, ו"הכל" מעל השמות
          <div className={'fbar-host' + (isReal(r) ? ' real' : '')}>
            <div className="fbar-wrap">
              <div className="stu fbar" role="group" aria-label="סינון לפי סטטוס">
                <div className="stu-name">
                  <button className="fall" aria-pressed={shown.size === 0} onClick={clearFilter}>
                    <span className="n">{counts.all}</span><span className="l">הכל</span>
                  </button>
                </div>
                <div className="seg">
                  {cols.map((s) => (
                    <button key={s} className={s === NO_ANSWER ? 'na' : undefined} aria-pressed={filter.has(s)} onClick={() => toggleFilter(s)}
                      aria-label={`${s}: ${counts[s]}`}>
                      <span className="n">{s === NO_ANSWER && counts[s] ? <small aria-hidden="true">⚠</small> : null}{counts[s]}</span>
                      <span className="l">{s}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </header>

      <main>
        {rv.smsTest && <div className="banner no-print" role="note"><Warn />מצב בדיקת SMS פעיל — הודעות נשלחות רק למספר הבדיקה, לא לתלמידים.</div>}
        {tab === 'review' && rv.loaded && <RequestsBar showApproved={!rv.review} focus={focusReq} />}
        {tab === 'review' && rv.review && <RepliesBar reviewId={rv.review.id} />}
        {tab === 'review' && rv.loaded && !rv.review && <Home rv={rv} />}
        {tab === 'review' && <ReviewList rv={rv} filter={shown} query={query} />}
        {tab === 'history' && <HistoryView admin={user.admin} />}
        {tab === 'print' && <PrintView />}
        {tab === 'admin' && <AdminView user={user} rv={rv} counts={counts} goReview={() => go('review')} />}
      </main>

      <nav className="tabs" role="tablist" aria-label="מסכים">
        {([['review', 'check', 'ביקורת'], ['history', 'chart', 'תוצאות'], ['print', 'print', 'הדפסה'], ['admin', 'gear', 'ניהול']] as const).map(([t, ic, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => go(t)}><Icon name={ic} />{label}</button>
        ))}
      </nav>
    </div>
  );
}

/* ---------- רשימת התלמידים ---------- */

function ReviewList({ rv, filter, query }: { rv: ReviewState; filter: ReadonlySet<Status>; query: string }) {
  const { toast, dialog } = useUi();
  const listRef = useRef<HTMLDivElement>(null);

  // תלמיד שסומן לסטטוס שלא בסינון נשאר רגע על המסך (רואים את הלחיצה) ואז נעלם בהחלקה
  const [linger, setLinger] = useState<ReadonlyMap<string, 'stay' | 'leave'>>(new Map());
  const lingerTimers = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  const setLingerPhase = useCallback((id: string, phase: 'stay' | 'leave' | null) => setLinger((m) => {
    const n = new Map(m);
    if (phase) n.set(id, phase); else n.delete(id);
    return n;
  }), []);
  const stopLinger = useCallback((id: string) => {
    lingerTimers.current.get(id)?.forEach(clearTimeout);
    lingerTimers.current.delete(id);
  }, []);
  useEffect(() => () => { lingerTimers.current.forEach((ts) => ts.forEach(clearTimeout)); }, []);
  // סינון שהשתנה — אין סיבה להשאיר שורות "בדרך החוצה"
  useEffect(() => { lingerTimers.current.forEach((ts) => ts.forEach(clearTimeout)); lingerTimers.current.clear(); setLinger(new Map()); }, [filter]);

  // סימון שהגיע מתשובת SMS: השורה נשארת במקומה ומהבהבת (INCOMING_MS), ורק אחר כך — אם הסטטוס לא בסינון — מחליקה החוצה.
  // כך שום שורה לא זזה פתאום מתחת לאצבע באמצע ביקורת.
  const seenIncoming = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, at] of rv.incoming) {
      const key = `${id}:${at}`;
      if (seenIncoming.current.has(key)) continue;
      seenIncoming.current.add(key);
      stopLinger(id);
      setLingerPhase(id, 'stay');
      lingerTimers.current.set(id, [
        setTimeout(() => {
          const e = rv.entries.get(id);
          const out = !!e && filter.size > 0 && !filter.has(columnOf(e.status));
          if (out) setLingerPhase(id, 'leave'); else { lingerTimers.current.delete(id); setLingerPhase(id, null); }
        }, INCOMING_MS),
        setTimeout(() => { lingerTimers.current.delete(id); setLingerPhase(id, null); }, INCOMING_MS + 280),
      ]);
    }
  }, [rv.incoming, rv.entries, filter, setLingerPhase, stopLinger]);

  const visible = useMemo(() => {
    const q = query.trim();
    return [...rv.entries.values()].filter((e) =>
      (filter.size === 0 || filter.has(columnOf(e.status)) || linger.has(e.id)) && (!q || `${e.last_name} ${e.first_name}`.includes(q)));
  }, [rv.entries, filter, query, linger]);

  // כמה "לא ענה" נשארו בכל אות — לפי כל התלמידים, בלי קשר לסינון/חיפוש
  // בביקורת אמת: כמה עוד "חסר" (בלי הערה — כלומר עוד לא נמצאו)
  const real = isReal(rv.review);
  const cols = real ? REAL_COLS : STATUSES;
  const left = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of rv.entries.values()) {
      const l = (e.last_name || e.first_name).charAt(0);
      const open = real ? e.status === 'חסר' && !e.note : e.status === NO_ANSWER;
      m.set(l, (m.get(l) || 0) + (open ? 1 : 0));
    }
    return m;
  }, [rv.entries, real]);

  // השורות שמורות (memo) ולא מתרנדרות כשהסינון משתנה — לכן הן מקבלות פונקציה קבועה שקוראת לגרסה העדכנית
  const setStatusLatest = useRef<(e: Entry, s: Status) => void>(() => {});
  const onSetRow = useCallback((e: Entry, s: Status) => setStatusLatest.current(e, s), []);
  const noteLatest = useRef<(e: Entry) => void>(() => {});
  const onNoteRow = useCallback((e: Entry) => noteLatest.current(e), []);

  if (!rv.loaded) return <div className="loading">טוען את הביקורת…</div>;
  if (!rv.review) return null;

  // בלי הודעה קופצת על כל סימון — טעות מתקנים בלחיצה על הכפתור הנכון
  const setStatus = (e: Entry, s: Status, _silent = false) => {
    if (e.status === s) return;
    rv.mark(e.id, s);
    stopLinger(e.id);
    if (filter.size && !filter.has(columnOf(s))) {
      setLingerPhase(e.id, 'stay');
      lingerTimers.current.set(e.id, [
        setTimeout(() => setLingerPhase(e.id, 'leave'), 380),
        setTimeout(() => { lingerTimers.current.delete(e.id); setLingerPhase(e.id, null); }, 380 + 280),
      ]);
    } else if (linger.has(e.id)) {
      setLingerPhase(e.id, null); // חזר לסטטוס שבסינון — נשאר
    }
  };
  setStatusLatest.current = setStatus;

  // "חסר" עם הערה: חלון קטן עם שדה טקסט (המקלדת נפתחת), שמירה ב-Enter
  noteLatest.current = async (e: Entry) => {
    let val = e.status === 'חסר' ? e.note || '' : '';
    const res = await dialog({
      title: `חסר — ${e.last_name} ${e.first_name}`, ok: 'שמור',
      body: (
        <label className="f">סיבה בקצרה (תופיע גם בהדפסה)
          <input className="note-input" defaultValue={val} maxLength={120} enterKeyHint="done" autoComplete="off"
            placeholder="למשל: באישור המשגיח" onChange={(ev) => { val = ev.target.value; }} />
        </label>
      ),
      onOk: () => val,
    });
    if (typeof res !== 'string') return;
    if (filter.size && !filter.has('חסר')) setStatus(e, 'חסר'); // אנימציית יציאה מהסינון כרגיל
    try { await rv.setNote(e.id, res); } catch (err) { toast(errMsg(err)); }
  };

  const onKey = (ev: React.KeyboardEvent, e: Entry) => {
    const step = ({ ArrowLeft: 1, ArrowRight: -1, ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[ev.key];
    if (!step) return;
    ev.preventDefault();
    const next = cols[(cols.indexOf(columnOf(e.status)) + step + cols.length) % cols.length];
    setStatusLatest.current(e, next);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-id="${e.id}"][aria-checked="true"]`)?.focus());
  };

  const noAnswer = [...rv.entries.values()].filter((e) => e.status === NO_ANSWER);
  const bulk = async () => {
    const ok = await dialog({ title: 'סימון כנוכחים', body: <p>לסמן <b>{noAnswer.length}</b> תלמידים שלא ענו כ&quot;נוכח&quot;?</p>, ok: 'סמן' });
    if (!ok) return;
    const ids = noAnswer.map((e) => e.id);
    try {
      await rv.markAll(ids, 'נוכח');
      toast(`${ids.length} סומנו כנוכחים`, { label: 'בטל', run: () => rv.markAll(ids, NO_ANSWER).catch(() => {}) });
    } catch (e) { toast(errMsg(e)); rv.reload(); }
  };

  if (!visible.length) return <div className="empty">אין תלמידים שמתאימים לסינון.</div>;

  const groups: [string, Entry[]][] = [];
  for (const e of visible) {
    const l = (e.last_name || e.first_name).charAt(0);
    if (!groups.length || groups[groups.length - 1][0] !== l) groups.push([l, []]);
    groups[groups.length - 1][1].push(e);
  }

  return (
    <div ref={listRef} className={'list-wrap' + (groups.length >= 4 ? ' has-alpha' : '')}>
      <AlphaIndex letters={groups.map((g) => g[0])} left={left} />
      {groups.map(([letter, items]) => {
        const n = left.get(letter) || 0;
        return (
        <section key={letter} aria-label={`אות ${letter}`} data-letter={letter}>
          <h3 className={'letter' + (n ? '' : ' done')} id={`L-${letter}`}>
            {letter}
            {n
              ? <span className="left-n" aria-label={`${n} לא ענו`}>{n}</span>
              : <span className="done-ic" role="img" aria-label="הושלם"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" /></svg></span>}
          </h3>
          <ul className="list">
            {items.map((e) => <StudentRow key={e.id} e={e} cols={cols} call={rv.hamal.get(e.id)} leaving={linger.get(e.id) === 'leave'} incoming={rv.incoming.has(e.id)} onSet={onSetRow} onNote={onNoteRow} onKey={onKey} />)}
          </ul>
        </section>
        );
      })}
      {!real && noAnswer.length > 0 && filter.size === 0 && !query && (
        <div className="bulk"><button className="btn ghost" onClick={bulk}>סמן את כל מי שלא ענה כנוכח ({noAnswer.length})</button></div>
      )}
    </div>
  );
}

const StudentRow = memoRow(function StudentRow({ e, cols, call, leaving, incoming, onSet, onNote, onKey }: {
  e: Entry; cols: readonly Status[]; call?: HamalCall; leaving?: boolean; incoming?: boolean; onSet: (e: Entry, s: Status) => void; onNote: (e: Entry) => void;
  onKey: (ev: React.KeyboardEvent, e: Entry) => void;
}) {
  // בביקורת אמת: "חסר" בלי הערה = עוד לא נמצא (מודגש כמו "לא ענה")
  const na = e.status === NO_ANSWER || (cols.length === 3 && e.status === 'חסר' && !e.note);
  const labelId = `lbl-${e.id}`;
  const col = columnOf(e.status);
  const note = e.status === 'חסר' ? e.note : '';
  return (
    <li className={'stu' + (na ? ' noans' : '') + (leaving ? ' leaving' : '') + (incoming ? ' sms-in' : '')}
      title={incoming ? 'סומן עכשיו מתשובת SMS' : undefined}>
      <div className="stu-name" id={labelId}>
        {e.last_name} {e.first_name}
        {note && <button className="stu-note" onClick={() => onNote(e)} aria-label={`הערה: ${note}. לחיצה לעריכה`}>{note}</button>}
        {call && e.status === 'חסר' && (
          <span className={'stu-hamal s-' + (call.busy ? 'busy' : call.state)} title='מהחמ"ל'>
            {call.busy ? `${call.by} מתקשר אליו` : `${[HAMAL_LABEL[call.state], call.note].filter(Boolean).join(' — ')} (${call.by})`}
          </span>
        )}
      </div>
      <div className="seg" role="radiogroup" aria-labelledby={labelId}>
        {cols.map((s) => {
          if (s === 'נוכח') return (
            <HoldButton key={s} id={e.id} checked={col === 'נוכח'} className={PRESENT_SUBS.includes(e.status) ? 'mil' : undefined}
              label={PRESENT_SUBS.includes(e.status) ? e.status : 'נוכח'}
              aria={PRESENT_SUBS.includes(e.status) ? `${e.status} (נחשב נוכח). לחיצה ארוכה לשינוי` : 'נוכח. לחיצה ארוכה למילואים, אשפוז או חתונה'}
              opts={PRESENT_OPTS} onTap={() => onSet(e, 'נוכח')}
              onPick={(k) => { if (k !== e.status) onSet(e, k as Status); }} onKey={(ev) => onKey(ev, e)} />
          );
          if (s === 'חסר') return (
            <HoldButton key={s} id={e.id} checked={col === 'חסר'} label="חסר"
              aria={note ? `חסר, עם הערה: ${note}` : 'חסר. לחיצה ארוכה להוספת הערה'}
              opts={CHASER_OPTS} onTap={() => onSet(e, 'חסר')}
              onPick={(k) => (k === 'note' ? onNote(e) : e.status !== 'חסר' && onSet(e, 'חסר'))} onKey={(ev) => onKey(ev, e)} />
          );
          return (
            <button key={s} role="radio" aria-checked={col === s} tabIndex={col === s ? 0 : -1} data-id={e.id}
              className={s === NO_ANSWER ? 'na' : undefined}
              onClick={() => onSet(e, s)} onKeyDown={(ev) => onKey(ev, e)}>{s}</button>
          );
        })}
      </div>
    </li>
  );
});

/**
 * כפתור סטטוס עם לחיצה ארוכה: לחיצה רגילה = הסטטוס עצמו. לחיצה ארוכה (או קליק ימני) פותחת בועה —
 * האפשרות הראשונה יושבת בדיוק מתחת לאצבע, והשנייה מתחתיה: גוררים למטה ומשחררים, כמו במקלדת של הטלפון.
 * "נוכח" ← מילואים / אשפוז / חתונה; "חסר" ← חסר עם הערה.
 */
const LONG_MS = 420;
type HoldOpt = { key: string; label: string };
const PRESENT_OPTS: HoldOpt[] = [{ key: 'נוכח', label: 'נוכח' }, { key: MILUIM, label: 'מילואים' }, { key: ISHPUZ, label: 'אשפוז' }, { key: WEDDING, label: 'חתונה / 7 ברכות' }];
const CHASER_OPTS: HoldOpt[] = [{ key: 'חסר', label: 'חסר' }, { key: 'note', label: 'עם הערה' }];

function HoldButton({ id, checked, label, aria, className, opts, atEnd, onTap, onPick, onKey }: {
  id: string; checked: boolean; label: string; aria: string; className?: string; opts: HoldOpt[]; atEnd?: boolean;
  onTap: () => void; onPick: (key: string) => void; onKey: (ev: React.KeyboardEvent) => void;
}) {
  const [open, setOpenRaw] = useState(false);
  const [up, setUp] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  // הבועה נפתחת למטה; כשאין מספיק מקום מעל התפריט התחתון — נפתחת למעלה (האפשרות הראשונה עדיין מתחת לאצבע)
  const setOpen = (v: boolean) => {
    if (v && wrap.current) {
      const r = wrap.current.getBoundingClientRect();
      const nav = document.querySelector('nav.tabs')?.getBoundingClientRect().top ?? window.innerHeight;
      setUp(r.top + opts.length * 50 + 16 > nav);
    }
    setOpenRaw(v);
  };
  const lp = useRef<{ t?: ReturnType<typeof setTimeout>; x: number; y: number; fired: boolean }>({ x: 0, y: 0, fired: false });

  const optAt = (x: number, y: number) =>
    (document.elementFromPoint(x, y)?.closest('[data-opt]') as HTMLElement | null)?.dataset.opt;
  const choose = (k: string) => { setOpen(false); setHot(null); onPick(k); };

  // כשהבועה פתוחה: גרירה לא גוללת את הדף, ונגיעה מחוץ לבועה סוגרת אותה
  useEffect(() => {
    if (!open) return;
    const noScroll = (ev: TouchEvent) => { if (lp.current.fired) ev.preventDefault(); };
    const outside = (ev: PointerEvent) => { if (!wrap.current?.contains(ev.target as Node)) { setOpen(false); setHot(null); } };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { setOpen(false); setHot(null); } };
    document.addEventListener('touchmove', noScroll, { passive: false });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('touchmove', noScroll);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <span className="lp-wrap" ref={wrap}>
      <button role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} data-id={id} aria-haspopup="menu" aria-label={aria}
        className={className}
        onPointerDown={(ev) => {
          ev.currentTarget.setPointerCapture?.(ev.pointerId); // הגרירה ממשיכה להגיע לכפתור גם מעל הבועה
          lp.current = { x: ev.clientX, y: ev.clientY, fired: false };
          clearTimeout(lp.current.t);
          lp.current.t = setTimeout(() => { lp.current.fired = true; setOpen(true); setHot(opts[0].key); navigator.vibrate?.(12); }, LONG_MS);
        }}
        onPointerMove={(ev) => {
          const c = lp.current;
          if (!c.fired) { if (Math.hypot(ev.clientX - c.x, ev.clientY - c.y) > 10) clearTimeout(c.t); return; }
          setHot(optAt(ev.clientX, ev.clientY) ?? null);
        }}
        onPointerUp={(ev) => {
          clearTimeout(lp.current.t);
          if (!lp.current.fired) return;
          const o = optAt(ev.clientX, ev.clientY);
          if (o) choose(o); // שחרור על אפשרות; אחרת הבועה נשארת פתוחה להקשה
          setHot(null);
        }}
        onPointerCancel={() => clearTimeout(lp.current.t)}
        onContextMenu={(ev) => { ev.preventDefault(); setOpen(true); }}
        onClick={() => {
          if (lp.current.fired) { lp.current.fired = false; return; } // הקליק שאחרי לחיצה ארוכה
          if (open) { setOpen(false); return; }
          onTap();
        }}
        onKeyDown={(ev) => {
          if ((ev.key === 'Enter' && ev.shiftKey) || ev.key === 'ContextMenu') { ev.preventDefault(); setOpen(true); return; }
          onKey(ev);
        }}>
        {label}
      </button>
      {open && (
        <span className={'lp-pop' + (atEnd ? ' at-end' : '') + (up ? ' up' : '')} role="menu">
          {opts.map((o) => (
            <button key={o.key} type="button" role="menuitem" data-opt={o.key} className={hot === o.key ? 'hot' : undefined}
              onClick={() => { lp.current.fired = false; choose(o.key); }}>{o.label}</button>
          ))}
        </span>
      )}
    </span>
  );
}

/* ---------- פס אותיות בצד + בועת אות בגלילה ---------- */

/** גובה הכותרת הנעוצה למעלה (כולל שורת הסינון) */
const topOffset = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr')) || 0;

function AlphaIndex({ letters, left }: { letters: string[]; left: Map<string, number> }) {
  const bar = useRef<HTMLDivElement>(null);
  const [bubble, setBubble] = useState('');
  const [active, setActive] = useState(false);
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flash = useCallback((l: string) => {
    setBubble(l);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setBubble(''), 650);
  }, []);

  // בזמן גלילה — בועה עם האות של הקטע הנוכחי
  useEffect(() => {
    let raf = 0;
    let lastY = window.scrollY;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const fast = Math.abs(window.scrollY - lastY) > 40;
        lastY = window.scrollY;
        if (!fast && !active) return;
        const hdr = topOffset();
        let cur = '';
        document.querySelectorAll<HTMLElement>('section[data-letter]').forEach((sec) => {
          if (sec.getBoundingClientRect().top - hdr <= 8) cur = sec.dataset.letter || '';
        });
        if (cur) flash(cur);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [flash, active]);

  const pick = (clientY: number) => {
    const el = bar.current;
    if (!el || !letters.length) return;
    const r = el.getBoundingClientRect();
    const i = Math.min(letters.length - 1, Math.max(0, Math.floor(((clientY - r.top) / r.height) * letters.length)));
    const l = letters[i];
    // גוללים לתחילת הקטע ולא לכותרת: הכותרת דביקה, והמיקום שלה הוא מיקום ה"נעיצה" (סוף הקטע)
    const sec = document.querySelector<HTMLElement>(`section[data-letter="${CSS.escape(l)}"]`);
    if (sec) {
      const hdr = topOffset();
      window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - hdr, behavior: 'instant' });
    }
    flash(l);
  };

  // הפס מוצג ישירות תחת body (portal): <main> זז בקפיצה העדינה בקצה הגלילה (transform),
  // ורכיב fixed שנמצא בתוכו היה נמדד לפי <main> במקום לפי המסך — והאותיות היו מתפזרות
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (letters.length < 4 || !mounted) return null;
  return createPortal(
    <>
      <div ref={bar} className={'alpha' + (active ? ' active' : '')} aria-hidden="true"
        onPointerDown={(e) => { setActive(true); e.currentTarget.setPointerCapture(e.pointerId); pick(e.clientY); }}
        onPointerMove={(e) => { if (active) pick(e.clientY); }}
        onPointerUp={() => setActive(false)} onPointerCancel={() => setActive(false)}>
        {letters.map((l) => <span key={l} className={left.get(l) ? 'left' : 'done'}>{l}</span>)}
      </div>
      <div className={'bubble' + (bubble ? ' show' : '')} aria-hidden="true">{bubble}</div>
    </>,
    document.body,
  );
}

// רינדור מחדש רק של השורה שהשתנתה — חשוב לרשימה של 150 תלמידים בטלפון
function memoRow<T extends { e: Entry; cols?: readonly Status[]; call?: HamalCall; leaving?: boolean; incoming?: boolean }>(C: React.FC<T>) {
  return memo(C, (a, b) => a.e === b.e && a.leaving === b.leaving && a.incoming === b.incoming && a.cols === b.cols && a.call === b.call);
}

function NoAnswerButton({ rv, count }: { rv: ReviewState; count: number }) {
  const sms = useSms(rv);
  return (
    <AsyncButton className="btn sendb" busyText="שולח…" disabled={!count} onClick={() => sms('noanswer', count)}
      aria-label={`שליחת SMS ל-${count} תלמידים שלא ענו`}>
      <SendDot k="sms" /> ללא ענו ({count})
    </AsyncButton>
  );
}

/* ---------- אחוז נוכחות: עיגול שמתקדם מימין לשמאל, וקונפטי כשעוברים 85% ---------- */

const PASS = 0.85;

function AttendanceTrack({ reviewId, present, total, loaded }: { reviewId: number; present: number; total: number; loaded: boolean }) {
  const ratio = total ? present / total : 0;
  const pct = Math.floor(ratio * 100); // עיגול כלפי מטה — שלא יוצג 85 לפני שבאמת עברנו
  const passed = ratio >= PASS;
  const [burst, setBurst] = useState(0);
  const prev = useRef<{ id: number; passed: boolean } | null>(null);

  useEffect(() => {
    if (!loaded || !total) return;
    const p = prev.current;
    // קונפטי רק במעבר מתחת ל-85% למעל, בתוך אותה ביקורת — לא בטעינה ולא כשנכנסים לביקורת שכבר עברה
    if (p && p.id === reviewId && !p.passed && passed) setBurst((b) => b + 1);
    prev.current = { id: reviewId, passed };
  }, [reviewId, passed, loaded, total]);

  return (
    <div className={'att' + (passed ? ' pass' : '')} role="img" aria-label={`אחוז נוכחות ${pct}%${passed ? ' — עובר' : ''}`}>
      {/* הקו לכל הרוחב; האחוזים נמדדים בתוך .att-in (רווח קטן בשני הצדדים, כדי שהגלולה לא תיחתך ב-0% וב-100%) */}
      <div className="att-track"><i style={{ width: `calc(var(--lead) + (100% - 2 * var(--lead)) * ${ratio})` }} /></div>
      <div className="att-in">
      <b className="att-goal" />
      {/* גלולה דקה עם האחוז, שמרכזה על הנקודה במסלול */}
      <span className="att-dot" style={{ '--p': `${ratio * 100}%` } as React.CSSProperties}><b>{pct}%</b></span>
      </div>
      {burst > 0 && <Confetti key={burst} />}
    </div>
  );
}

function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setOn(false); return; }
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    c.width = W * dpr; c.height = H * dpr; ctx.scale(dpr, dpr);
    const colors = ['#2e7d32', '#43a047', '#fbc02d', '#1e88e5', '#e53935', '#8e24aa', '#ffffff'];
    const parts = Array.from({ length: 160 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
      vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4,
      w: 5 + Math.random() * 5, h: 8 + Math.random() * 6,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      color: colors[(Math.random() * colors.length) | 0],
    }));
    const start = performance.now();
    const DUR = 2000;
    let raf = 0;
    const frame = (t: number) => {
      const k = (t - start) / DUR;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = k > 0.7 ? Math.max(0, (1 - k) / 0.3) : 1;
      for (const p of parts) {
        p.vy += 0.38; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 2);
        ctx.restore();
      }
      if (k < 1) raf = requestAnimationFrame(frame); else setOn(false);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return on ? <canvas ref={ref} className="confetti" aria-hidden="true" /> : null;
}

/* ---------- מסך הבית: בחירת סוג ביקורת ---------- */

const START_TYPES = [
  { type: 'פנימית', title: 'פנימית', sub: 'כל התלמידים', urgent: false },
  { type: 'חיצונית 00', title: 'אמת 00', sub: 'תלמידי 00', urgent: true },
  { type: 'חיצונית 02', title: 'אמת 02', sub: 'תלמידי 02', urgent: true },
];

function Home({ rv }: { rv: ReviewState }) {
  const { toast } = useUi();
  const sms = useSms(rv);
  const [busy, setBusy] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  // גודל הריבועים לפי המקום שבאמת נשאר על המסך (אחרי כותרת, באנרים וסרגל תחתון) — בלי גלילה
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const GAP = 12;
    const fit = () => {
      // המקום מתחילת הריבועים ועד סוף המסך, פחות מה שהדף שומר מתחתיהם (ריווח מעל הסרגל התחתון)
      const pad = (el: Element | null) => (el ? parseFloat(getComputedStyle(el).paddingBottom) || 0 : 0);
      const below = pad(box.closest('main')) + pad(box.closest('.app'));
      const avail = window.innerHeight - (box.getBoundingClientRect().top + window.scrollY) - below;
      const size = Math.max(96, Math.min(box.clientWidth, (avail - GAP * 2) / 3));
      box.style.setProperty('--sq-size', `${Math.floor(size)}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit); };
  }, []);

  const start = async (type: string) => {
    if (busy) return;
    setBusy(type);
    try {
      const res = await api<{ id: number; count: number; skipped: { name: string; reason: string }[] }>('/api/review', { body: { type } });
      await rv.reload();
      if (res.skipped.length) toast(`${res.skipped.length} תלמידים לא נטענו (חסרה ת"ז או כפילות)`);
      await sms('start', res.count, res.id, { combined: true });
    } catch (e) {
      if ((e as { status?: number }).status === 409) { toast('כבר נפתחה ביקורת — מציג אותה'); await rv.reload(); }
      else toast(errMsg(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="home">
      <p className="sub">ביקורת חדשה · {rv.session || '…'} (נקבע לפי השעה)</p>
      <div className="starts" ref={boxRef}>
        {START_TYPES.map((t) => (
          <button key={t.type} className={'start' + (t.urgent ? ' urgent' : '')} onClick={() => start(t.type)} disabled={!!busy} aria-busy={busy === t.type}
            aria-label={`ביקורת ${t.title} — ${t.sub}`}>
            <span className="k">{t.urgent && <span className="siren" aria-hidden="true" />}ביקורת</span>
            <span className="t">{busy === t.type ? 'טוען…' : t.title}</span>
            <span className="s">{t.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
