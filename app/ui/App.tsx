'use client';

import { EmergencyFab } from './emergency';
import { UpdateBar, useUpdate } from './update';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, AsyncButton, columnOf, errMsg, Icon, ISHPUZ, MILUIM, NO_ANSWER, PRESENT_SUBS, WEDDING, STATUSES, UiProvider, useUi, Warn, type Status } from './kit';
import { AdminView, CloseReviewButton } from './views';
import { Results } from './results';
import { useSms, ScheduledChip, toNoAnswer } from './useSms';
import { typeLabel } from './kit';
import { LockGate } from './lock';
import { useSoftOverscroll } from './overscroll';
import { BridgeWarn, RepliesBar, RepliesSheet, SendDot, useReplies } from './replies';
import { MicGlyph, useVoice, useVoiceData, VoiceCards, VoiceLive, VoicePanel, VoicePops } from './voice';
import { RequestsBar } from './requests';
import { AlphaIndex, AttendanceTrack } from './track';

type User = { email: string; name: string; admin: boolean; google?: boolean; named?: boolean };
/**
 * רכיבים צפים (כפתורים, חלונית ההקלטה) מוצגים ישירות תחת body: <main> זז בקפיצה העדינה בקצה הגלילה (transform),
 * ורכיב fixed שבתוכו היה זז איתו — הכפתורים "קפצו" בתחתית הרשימה
 */
function Float({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => setEl(document.body), []);
  return el ? createPortal(children, el) : null;
}

export type Review = { id: number; number: number | null; session: string; type: string; date_heb: string; time: string };
export type Entry = { id: string; last_name: string; first_name: string; status: Status; note?: string; updated_by?: string };
/** עדכון מהחמ"ל של ביקורת אמת: מי מתקשר / מה התלמיד אמר */
export type HamalCall = { id: string; by: string; state: string; note: string; ago: number; busy: boolean };
const HAMAL_LABEL: Record<string, string> = { calling: 'התקשר אליו', coming: 'בדרך', noanswer: 'לא ענה', cant: 'לא יכול להגיע', other: '' };
/** ביקורת אמת: רק נוכח / חסר / נרשם */
const REAL_COLS: readonly Status[] = ['נוכח', 'חסר', 'נרשם'];
export const isReal = (r: { type: string } | null | undefined) => !!r?.type.startsWith('חיצונית');

/** סימון שהגיע מתשובת SMS של התלמיד (lib/inbound.ts) */
const AUTO_BY = 'תשובת SMS';
const EXITS_BY = 'דף יציאות';   // סומן "נרשם" לפי דף היציאות (אפליקציית המזכירות)
const VOICE_BY = 'הקלטה';       // סומן "נוכח" מהקלטה קולית (lib/voice.ts)
/** כמה זמן שורה שסומנה מ-SMS מהבהבת בצהוב לפני שהיא מתנהגת כמו כל סימון (ונעלמת אם לא בסינון) */
export const INCOMING_MS = 2600;
const LEAVE_MS = 280;
const ARRIVE_MS = 1500; // פס החרדל במקום שבו שורה עומדת להיכנס
const ENTER_MS = 300;   // השורה נפתחת (globals.css: row-in)
type Phase = 'stay' | 'leave' | 'arrive' | 'enter'; // אורך אנימציית היציאה (globals.css: row-out)
type Tab = 'review' | 'history' | 'admin';

export default function App({ user }: { user: User }) {
  // כניסת מנהל עם Google נשמרת 30 יום — בלי הנעילה שבכל פתיחה (שנועדה לכניסה בסיסמה משותפת)
  if (user.google) return <UiProvider><Shell user={user} /></UiProvider>;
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
  const [smsAt, setSmsAt] = useState<string | null>(null);
  const [replied, setReplied] = useState<ReadonlySet<string>>(new Set());   // מי כבר שלח תשובה בביקורת הזו   // SMS ל"לא ענו" שמתוזמן לשעה הזו
  const [session, setSession] = useState('');
  const [groupText, setGroupText] = useState('');
  const [hamal, setHamal] = useState<ReadonlyMap<string, HamalCall>>(new Map());
  const [sync, setSync] = useState<{ text: string; err?: boolean }>({ text: 'טוען…' });
  const pending = useRef(new Map<string, Status>());
  // תלמידים שסומנו עכשיו מתשובת SMS (מזהה ← מתי) — השורה שלהם מהבהבת
  const [incoming, setIncoming] = useState<ReadonlyMap<string, number>>(new Map());
  // ומה היה הסטטוס שלהם רגע לפני (כדי לדעת אם השורה נכנסת לסינון)
  const incomingFrom = useRef(new Map<string, Status>());
  const since = useRef<string>('');
  const reviewId = useRef<number | null>(null);
  const inflight = useRef(false);
  const noteSaving = useRef(0);

  const load = useCallback(async (full = false) => {
    const q = !full && since.current && reviewId.current ? `?since=${encodeURIComponent(since.current)}` : '';
    const r = await api<{ review: Review | null; entries: Entry[]; full: boolean; now: string; smsTest: boolean; session: string; groupText?: string; hamal?: HamalCall[]; smsAt?: string | null; replied?: string[] }>(`/api/review${q}`);
    since.current = r.now;
    setSmsAt(r.smsAt || null);
    setReplied((prev) => { const l = r.replied || []; return l.length === prev.size && l.every((x) => prev.has(x)) ? prev : new Set(l); });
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
      return !pending.current.has(e.id) && old && old.status !== e.status && (e.updated_by === AUTO_BY || e.updated_by === EXITS_BY || (e.updated_by || '').startsWith(VOICE_BY));
    }).map((e) => e.id) : [];
    arrived.forEach((id) => { const o = shown.get(id); if (o) incomingFrom.current.set(id, o.status); });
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

  // דף היציאות: בפתיחת ביקורת וכל דקה — מי שרשום ביציאה עכשיו מסומן "נרשם" (ומהבהב כמו סימון מ-SMS)
  const openId = review?.id ?? null;   // (/api/review מחזיר רק ביקורת פתוחה)
  useEffect(() => {
    if (!openId) return;
    const run = () => api<{ marked?: number; back?: number }>(`/api/review/${openId}/exits`, { body: {} })
      .then((r) => { if (r.marked || r.back) load().catch(() => {}); }).catch(() => {});
    const first = setTimeout(run, 1200);
    const t = setInterval(() => { if (!document.hidden) run(); }, 60000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [openId, load]);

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
  /** סימון שעוד לא נשמר — אז לא מרעננים לגרסה חדשה */
  const unsaved = useCallback(() => !!(pending.current.size || inflight.current || noteSaving.current), []);

  return { review, entries, loaded, sync, smsTest, smsAt, replied, session, groupText, hamal, mark, markAll, setNote, reload: () => load(true), waitSaved, unsaved, incoming, incomingFrom: incomingFrom.current };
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
  const [searchOpen, setSearchOpen] = useState(false);
  const { toast, dialog } = useUi();
  // כניסה עם Google: שואלים פעם אחת את השם המלא (מופיע בתמלול ההקלטות ובחמ"ל)
  useEffect(() => {
    if (!user.google || user.named) return;
    let val = '';
    const ask = async (): Promise<void> => {
      const res = await dialog({
        title: 'מה השם המלא שלך?', ok: 'שמור', cancel: false,
        body: (
          <label className="f">פעם אחת בלבד — כך יופיע השם שלך בהקלטות ובחמ&quot;ל
            <input className="note-input" maxLength={40} enterKeyHint="done" autoComplete="name" placeholder="שם פרטי ומשפחה"
              onChange={(ev) => { val = ev.target.value; }} />
          </label>
        ),
        onOk: () => val,
      });
      if (typeof res !== 'string' || res.trim().length < 2) return ask();
      try { await api('/api/me', { body: { name: res } }); location.reload(); }
      catch (e) { toast(errMsg(e)); return ask(); }
    };
    ask();
  }, [user.google, user.named, dialog, toast]);

  const [focusReq, setFocusReq] = useState<number | undefined>();
  // תשובות SMS לא ברורות: כפתור אחד בתחתית → חלונית עם כל הכרטיסיות. "חזור" בטלפון סוגר אותה.
  // תשובות SMS — רק בביקורת פנימית (בביקורת אמת אין קליטת תשובות בכלל)
  const rp = useReplies(rv.review && !isReal(rv.review) ? rv.review.id : undefined);
  const newVersion = useUpdate(rv.unsaved);
  const [repOpen, setRepOpen] = useState<{ focus?: string } | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);
  const vd = useVoiceData(rv.review?.id, voiceOn);
  const voice = useVoice({ reviewId: rv.review?.id, entries: rv.entries, real: isReal(rv.review), vd, refresh: rv.reload });
  useEffect(() => setVoiceOn(voice.on), [voice.on]);
  const toCheck = rp.waiting.length + vd.items.length;
  const stopVoice = voice.stop;
  useEffect(() => { if (tab !== 'review' || !rv.review) stopVoice(); }, [tab, rv.review, stopVoice]);
  const openReplies = useCallback((focus?: string) => { setRepOpen({ focus }); try { if (!history.state?.rep) history.pushState({ rep: 1 }, ''); } catch {} }, []);
  const closeReplies = useCallback(() => { if (history.state?.rep) history.back(); else setRepOpen(null); }, []);
  useEffect(() => {
    const onPop = () => { if (!history.state?.rep) setRepOpen(null); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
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
          {/* בשורת הכותרת: חיפוש, SMS ל"לא ענו" (או חמ"ל), וצג השמירה — כדי שפס האחוזים יקבל את כל הרוחב */}
          {tab === 'review' && r && <>
            <button type="button" className={'icon-btn search-tg' + (searchOpen || query ? ' on' : '')} aria-label="חיפוש תלמיד" aria-pressed={searchOpen || !!query}
              onClick={() => { if (searchOpen || query) { setQuery(''); setSearchOpen(false); } else setSearchOpen(true); }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
            </button>
            {!isReal(r) && <NoAnswerButton rv={rv} count={toNoAnswer(rv)} />}
            {/* נפתח בלשונית נפרדת — הביקורת נשארת פתוחה כאן ולא יוצאים ממנה בטעות */}
            {isReal(r) && <a className="btn hamal-go" href="/hamal" target="_blank" rel="noopener" aria-label='פתיחת החמ"ל בלשונית חדשה'>חמ״ל<span aria-hidden="true">↗</span></a>}
          </>}
          <SyncMark text={rv.sync.text} err={rv.sync.err} />
        </div>
        {tab === 'review' && r && (
          <div className="tools">
            <div className="row2">
              {searchOpen || query
                ? <>
                  <label className="sr-only" htmlFor="search">חיפוש תלמיד</label>
                  <input id="search" className="search" type="search" placeholder="חיפוש תלמיד" autoComplete="off" enterKeyHint="search" autoFocus
                    value={query} onChange={(e) => setQuery(e.target.value)}
                    onBlur={() => { if (!query) setSearchOpen(false); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { setQuery(''); setSearchOpen(false); } }} />
                  <button type="button" className="icon-btn search-x" aria-label="סגירת החיפוש" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); setSearchOpen(false); }}>✕</button>
                </>
                : <AttendanceTrack reviewId={r.id} present={counts['נוכח'] + counts['בישוב']} total={counts.all} loaded={rv.loaded} />}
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
                    <button key={s} className={s === NO_ANSWER || (cols.length === 3 && s === 'חסר') ? 'na' : undefined} aria-pressed={filter.has(s)} onClick={() => toggleFilter(s)}
                      aria-label={`${s}: ${counts[s]}`}>
                      <span className="n">{(s === NO_ANSWER || (cols.length === 3 && s === 'חסר')) && counts[s] ? <small aria-hidden="true">⚠</small> : null}{counts[s]}</span>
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
        <UpdateBar show={newVersion} />
        {rv.smsTest && <div className="banner no-print" role="note"><Warn />מצב בדיקת SMS פעיל — הודעות נשלחות רק למספר הבדיקה, לא לתלמידים.</div>}
        {tab === 'review' && rv.loaded && <RequestsBar showApproved={!rv.review} focus={focusReq} />}
        {tab === 'review' && rv.loaded && !rv.review && <Home rv={rv} />}
        {tab === 'review' && <ReviewList rv={rv} filter={shown} query={query} smsWait={rp.waitIds} onSms={openReplies} />}
        {tab === 'review' && rv.review && !query && <CloseReviewButton rv={rv} counts={counts} />}
        {tab === 'review' && rv.review && !isReal(rv.review) && <BridgeWarn rp={rp} />}
        {/* כפתורים צפים: "לבדיקה" (תשובות SMS / וואטסאפ ושמות מהמיקרופון) ומעליו — לא מתחת — המיקרופון */}
        {tab === 'review' && rv.review && (
          <Float>
          <FabDock force={voice.on || voice.thinking} badges={{ check: toCheck, test: rv.smsTest, rec: voice.on || voice.thinking }}>
            {(toCheck > 0 || rp.applied.length > 0 || rp.kept.length > 0 || voice.log.length > 0) && (
              <button type="button" className={'fab fab-check' + (toCheck ? ' has' : '')} onClick={() => openReplies()}
                aria-label={toCheck ? `${toCheck} לבדיקה — פתיחה` : 'תשובות שנקלטו ותמלול'}>
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></svg>
                {toCheck > 0 && <span className="fab-n">{toCheck}</span>}
              </button>
            )}
            {/* בזמן ההקלטה הכפתור הוא חץ שליחה בתוך החלונית; אחרי הסיום — טבעת מסתובבת עד שהזיהוי נגמר, ואז ✓ לרגע */}
            <button type="button" className={'fab fab-mic' + (voice.on ? ' live' : voice.thinking ? ' proc' : voice.done ? ' done' : '') + (voice.on && voice.thinking ? ' think' : '')}
              onClick={voice.toggle} aria-pressed={voice.on} aria-busy={!voice.on && voice.thinking}
              aria-label={voice.on ? 'סיום ההקלטה' : voice.thinking ? 'מזהה את מה שהוקלט… (לחיצה — הקלטה חדשה)' : 'סימון נוכחים בקול'}>
              {voice.on
                ? <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                : voice.done && !voice.thinking
                  ? <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
                  : <MicGlyph size={26} />}
            </button>
            {!isReal(rv.review) && <EmergencyFab inline />}
            {user.admin && <TestModeButton on={rv.smsTest} reload={rv.reload} />}
          </FabDock>
          <VoiceLive v={voice} me={user.name} />
          <VoicePops pops={voice.pops} />
          </Float>
        )}
        {tab === 'review' && rv.loaded && !rv.review && user.admin && (
          <Float><FabDock badges={{ test: rv.smsTest }}><TestModeButton on={rv.smsTest} reload={rv.reload} /></FabDock></Float>
        )}
        {repOpen && rv.review && (
          <RepliesSheet rp={rp} cols={cols} focus={repOpen.focus} onClose={closeReplies} statusOf={(id) => rv.entries.get(id)?.status}
            extraCount={vd.items.length} extra={<VoiceCards vd={vd} entries={rv.entries} mark={rv.mark} />}
            after={(rp.applied.length || rp.kept.length || voice.log.length) ? <>
              <RepliesBar rp={rp} statusOf={(id) => rv.entries.get(id)?.status} />
              {voice.log.length > 0 && (
                <details className="reply done vlog">
                  <summary className="reply-sum"><span className="sdot mic" aria-hidden="true"><MicGlyph size={13} /></span><b className="rs-title">תמלול המיקרופון</b><span className="rs-n">{voice.log.length} משפטים</span></summary>
                  <VoicePanel v={voice} me={user.name} full />
                </details>
              )}
            </> : null} />
        )}
        {tab === 'history' && <Results admin={user.admin} />}
        {tab === 'admin' && <AdminView user={user} rv={rv} counts={counts} goReview={() => go('review')} />}
      </main>

      <nav className="tabs" role="tablist" aria-label="מסכים">
        {([['review', 'check', 'ביקורת'], ['history', 'chart', 'תוצאות'], ['admin', 'gear', 'ניהול']] as const).map(([t, ic, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => go(t)}><Icon name={ic} />{label}</button>
        ))}
      </nav>
    </div>
  );
}

/* ---------- רשימת התלמידים ---------- */

function ReviewList({ rv, filter, query, smsWait, onSms }: { rv: ReviewState; filter: ReadonlySet<Status>; query: string; smsWait: ReadonlySet<string>; onSms: (studentId: string) => void }) {
  const { toast, dialog } = useUi();
  const listRef = useRef<HTMLDivElement>(null);

  // תלמיד שסומן לסטטוס שלא בסינון נשאר רגע על המסך (רואים את הלחיצה) ואז נעלם בהחלקה
  const [linger, setLinger] = useState<ReadonlyMap<string, Phase>>(new Map());
  const lingerTimers = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  const setLingerPhase = useCallback((id: string, phase: Phase | null) => setLinger((m) => {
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

  // הרשימה לא מתקצרת מתחת לאצבע: לפני כל סימון "נועלים" את הגובה הנוכחי שלה (min-height),
  // ומשחררים רק את מה שכבר מחוץ למסך כשגוללים. בלי זה — בסוף הרשימה הדף מתקצר, הדפדפן מקפיץ את הגלילה,
  // ובכרום בטלפון שורת הכתובת מופיעה לרגע והתפריט התחתון "יורד".
  const contentRef = useRef<HTMLDivElement>(null);
  const hold = useCallback(() => {
    const w = listRef.current;
    if (!w) return;
    const h = Math.ceil(w.getBoundingClientRect().height);
    if (h > (parseFloat(w.style.minHeight) || 0)) w.style.minHeight = `${h}px`;
  }, []);
  useEffect(() => { if (listRef.current) listRef.current.style.minHeight = ''; }, [filter, query]);
  useEffect(() => {
    const trim = () => {
      const w = listRef.current, c = contentRef.current;
      const min = w ? parseFloat(w.style.minHeight) || 0 : 0;
      if (!w || !c || !min) return;
      const need = Math.ceil(Math.max(c.getBoundingClientRect().height, window.innerHeight - w.getBoundingClientRect().top));
      if (need < min) w.style.minHeight = need <= c.getBoundingClientRect().height ? '' : `${need}px`;
    };
    window.addEventListener('scroll', trim, { passive: true });
    return () => window.removeEventListener('scroll', trim);
  }, []);

  // סימון שהגיע מתשובת SMS: השורה נשארת במקומה ומהבהבת (INCOMING_MS), ורק אחר כך — אם הסטטוס לא בסינון — מחליקה החוצה.
  // כך שום שורה לא זזה פתאום מתחת לאצבע באמצע ביקורת.
  const seenIncoming = useRef(new Set<string>());
  useEffect(() => {
    for (const [id, at] of rv.incoming) {
      const key = `${id}:${at}`;
      if (seenIncoming.current.has(key)) continue;
      seenIncoming.current.add(key);
      stopLinger(id);
      // הפוך: התלמיד עובר לסטטוס שבסינון — שורה עומדת להיכנס. קודם מהבהב פס חרדל במקום שבו היא תיכנס, ואז היא נפתחת.
      const now = rv.entries.get(id), from = rv.incomingFrom.get(id);
      if (now && from && filter.size > 0 && filter.has(columnOf(now.status)) && !filter.has(columnOf(from))) {
        setLingerPhase(id, 'arrive');
        lingerTimers.current.set(id, [
          setTimeout(() => setLingerPhase(id, 'enter'), ARRIVE_MS),
          setTimeout(() => { lingerTimers.current.delete(id); setLingerPhase(id, null); }, ARRIVE_MS + ENTER_MS + 40),
        ]);
        continue;
      }
      // לא היה על המסך ולא עובר לסטטוס שעל המסך — לא מציגים אותו בכלל (שום שורה לא נכנסת בלי התראה מראש);
      // רק משולש חרדל קטן קופץ מכפתור הסינון הישן לחדש, שיהיה ברור שמשהו זז
      if (filter.size > 0 && from && !filter.has(columnOf(from)) && !(now && filter.has(columnOf(now.status)))) {
        if (now && columnOf(now.status) !== columnOf(from)) flyBetween(columnOf(from), columnOf(now.status));
        continue;
      }
      setLingerPhase(id, 'stay');
      lingerTimers.current.set(id, [
        setTimeout(() => {
          const e = rv.entries.get(id);
          const out = !!e && filter.size > 0 && !filter.has(columnOf(e.status));
          if (out) { hold(); setLingerPhase(id, 'leave'); } else { lingerTimers.current.delete(id); setLingerPhase(id, null); }
        }, INCOMING_MS),
        setTimeout(() => { lingerTimers.current.delete(id); setLingerPhase(id, null); }, INCOMING_MS + LEAVE_MS + 40),
      ]);
    }
  }, [rv.incoming, rv.entries, filter, setLingerPhase, stopLinger, hold]);

  // שורה (או כותרת אות) שיוצאת: האנימציה מתחילה מהגובה האמיתי שלה — בלי "קפיצה" בסוף
  useLayoutEffect(() => {
    listRef.current?.querySelectorAll<HTMLElement>('li.stu.leaving, section.gone > .letter').forEach((el) => {
      if (!el.style.getPropertyValue('--h')) el.style.setProperty('--h', `${el.offsetHeight}px`);
    });
  });

  // הדף לא מתקצר מתחת לאצבע: מה שיצא מהרשימה מתמלא ברווח ריק בסופה, שנעלם רק כשהוא כבר מחוץ למסך.
  // (בלי זה, בסוף הרשימה הדפדפן קופץ — ובכרום בטלפון גם שורת הכתובת והתפריט התחתון זזים)
  const visible = useMemo(() => {
    const q = query.trim();
    return [...rv.entries.values()].filter((e) =>
      (q ? `${e.last_name} ${e.first_name}`.includes(q) : (filter.size === 0 || filter.has(columnOf(e.status)) || linger.has(e.id))));   // חיפוש מחפש בכולם, בלי קשר לסינון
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
    hold();
    rv.mark(e.id, s);
    stopLinger(e.id);
    if (filter.size && !filter.has(columnOf(s))) {
      setLingerPhase(e.id, 'stay');
      lingerTimers.current.set(e.id, [
        setTimeout(() => { hold(); setLingerPhase(e.id, 'leave'); }, 380),
        setTimeout(() => { lingerTimers.current.delete(e.id); setLingerPhase(e.id, null); }, 380 + LEAVE_MS + 40),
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

  // פס האותיות לפי הרשימה המלאה — לא נעלם כשמסננים. גם כשאין תוצאות נשארים באותו פריסה, כדי שכפתורי הסינון לא יזוזו
  const alphaOn = new Set([...rv.entries.values()].map((e) => (e.last_name || e.first_name).charAt(0))).size >= 4;
  if (!visible.length) return <div className={'list-wrap' + (alphaOn ? ' has-alpha' : '')}><div className="empty">{query.trim() ? 'לא נמצא תלמיד בשם הזה.' : 'אין תלמידים שמתאימים לסינון.'}</div></div>;
  const groups: [string, Entry[]][] = [];
  for (const e of visible) {
    const l = (e.last_name || e.first_name).charAt(0);
    if (!groups.length || groups[groups.length - 1][0] !== l) groups.push([l, []]);
    groups[groups.length - 1][1].push(e);
  }

  return (
    <div ref={listRef} className={'list-wrap' + (alphaOn ? ' has-alpha' : '')}>
      <AlphaIndex letters={groups.map((g) => g[0])} left={left} keep={alphaOn} />
      <div ref={contentRef}>
      {groups.map(([letter, items]) => {
        const n = left.get(letter) || 0;
        return (
        <section key={letter} aria-label={`אות ${letter}`} data-letter={letter}
          className={items.every((e) => linger.get(e.id) === 'leave') ? 'gone' : items.every((e) => linger.get(e.id) === 'enter') ? 'fresh' : undefined}>
          {/* אות שכל השורות בה עוד רק "עומדות להיכנס" — בלי כותרת, כדי ששום דבר לא יזוז לפני הזמן */}
          {!items.every((e) => linger.get(e.id) === 'arrive') && <h3 className={'letter' + (n ? '' : ' done')} id={`L-${letter}`}>
            {letter}
            {n
              ? <span className="left-n" aria-label={`${n} לא ענו`}>{n}</span>
              : <span className="done-ic" role="img" aria-label="הושלם"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" /></svg></span>}
          </h3>}
          <ul className="list">
            {items.map((e) => linger.get(e.id) === 'arrive'
              ? <li key={e.id} className="stu-arrive" role="img" aria-label={`${e.last_name} ${e.first_name} נכנס עכשיו מתשובת SMS`}><span className="arr-dot"><WarnTri /></span></li>
              : <StudentRow key={e.id} e={e} cols={cols} call={rv.hamal.get(e.id)} leaving={linger.get(e.id) === 'leave'} entering={linger.get(e.id) === 'enter'} incoming={rv.incoming.has(e.id)} sms={smsWait.has(e.id)} onSms={onSms} onSet={onSetRow} onNote={onNoteRow} onKey={onKey} />)}
          </ul>
        </section>
        );
      })}
      {!real && noAnswer.length > 0 && filter.size === 0 && !query && (
        <div className="bulk"><button className="btn ghost" onClick={bulk}>סמן את כל מי שלא ענה כנוכח ({noAnswer.length})</button></div>
      )}
      </div>
    </div>
  );
}

const StudentRow = memoRow(function StudentRow({ e, cols, call, leaving, entering, incoming, sms, onSms, onSet, onNote, onKey }: {
  e: Entry; cols: readonly Status[]; call?: HamalCall; leaving?: boolean; entering?: boolean; incoming?: boolean; sms?: boolean; onSms: (id: string) => void; onSet: (e: Entry, s: Status) => void; onNote: (e: Entry) => void;
  onKey: (ev: React.KeyboardEvent, e: Entry) => void;
}) {
  // בביקורת אמת: "חסר" בלי הערה = עוד לא נמצא (מודגש כמו "לא ענה")
  const na = e.status === NO_ANSWER || (cols.length === 3 && e.status === 'חסר' && !e.note);
  const labelId = `lbl-${e.id}`;
  const col = columnOf(e.status);
  const note = e.status === 'חסר' ? e.note : '';
  return (
    <li className={'stu' + (na ? ' noans' : ' bar-' + (e.status === 'בישוב' ? 'b' : e.status === 'חסר' ? 'c' : e.status === 'נרשם' ? 'n' : 'p')) + (leaving ? ' leaving' : '') + (entering ? ' entering' : '') + (incoming ? ' sms-in' : '')}
      title={incoming ? (e.updated_by === EXITS_BY ? 'סומן עכשיו לפי דף היציאות' : (e.updated_by || '').startsWith(VOICE_BY) ? 'סומן עכשיו מההקלטה' : 'סומן עכשיו מתשובת SMS') : undefined}>
      {/* מי שכבר סומן: פס בצבע הסטטוס בצד (כמו פס "לא ענה"), בלי צביעת הרקע */}
      <div className="stu-name" id={labelId}>
        {e.last_name} {e.first_name}
        {sms && <button className="stu-sms" onClick={() => onSms(e.id)} aria-label="יש תשובת SMS לא ברורה — לחיצה לאישור"><SendDot k="sms" /></button>}
        {note && <button className="stu-note" onClick={() => onNote(e)} aria-label={`הערה: ${note}. לחיצה לעריכה`}>{note}</button>}
        {call && e.status === 'חסר' && (
          <span className={'stu-hamal s-' + (call.busy ? 'busy' : call.state)} title='מהחמ"ל'>
            {call.busy ? `${call.by} מתקשר אליו` : `${[HAMAL_LABEL[call.state], call.note].filter(Boolean).join(' — ')} (${call.by})`}
          </span>
        )}
      </div>
      {incoming && <WarnTri />}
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
            <HoldButton key={s} id={e.id} checked={col === 'חסר'} label="חסר" className={cols.length === 3 ? 'na' : undefined}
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

// רינדור מחדש רק של השורה שהשתנתה — חשוב לרשימה של 150 תלמידים בטלפון
/** משולש אזהרה (חרדל, סימן קריאה שחור) — בשורה שסומנה עכשיו מתשובת SMS */
const TRI_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 3.6a2 2 0 0 1 3.4 0l8.3 14.4A2 2 0 0 1 20.3 21H3.7A2 2 0 0 1 2 18L10.3 3.6Z" fill="#E1AD01" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 9v5.2" stroke="#111" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.4" fill="#111"/></svg>';

/** משולש חרדל שקופץ בקשת מכפתור סינון אחד לאחר (תלמיד עבר בין שני סטטוסים שלא מוצגים) */
function flyBetween(a: string, b: string) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const btn = (s: string) => [...document.querySelectorAll<HTMLElement>('.fbar .seg button')].find((x) => x.getAttribute('aria-label')?.startsWith(`${s}:`));
  const A = btn(a), B = btn(b);
  if (!A || !B) return;
  const ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect();
  if (ra.bottom < 0 || rb.bottom < 0 || ra.top > innerHeight || rb.top > innerHeight) return;
  const x0 = ra.left + ra.width / 2, y0 = ra.top + ra.height / 2, x1 = rb.left + rb.width / 2, y1 = rb.top + rb.height / 2;
  const up = Math.min(y0, y1) - 34;
  const el = document.createElement('span');
  el.className = 'fly-warn';
  el.innerHTML = TRI_SVG;
  document.body.append(el);
  const at = (x: number, y: number, sc: number) => `translate(${x}px, ${y}px) scale(${sc})`;
  el.animate([
    { transform: at(x0, y0, .3), opacity: 0 },
    { transform: at(x0, y0 - 14, 1.15), opacity: 1, offset: .22 },
    { transform: at((x0 + x1) / 2, up, 1), opacity: 1, offset: .55 },
    { transform: at(x1, y1 - 10, 1), opacity: 1, offset: .85 },
    { transform: at(x1, y1, .35), opacity: 0 },
  ], { duration: 1150, easing: 'ease-in-out' }).finished.then(() => el.remove(), () => el.remove());
  B.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 320, delay: 1000, easing: 'ease-out' });
}

function WarnTri() {
  return (
    <span className="stu-warn" role="img" aria-label="סומן עכשיו מתשובת SMS">
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
        <path d="M10.3 3.6a2 2 0 0 1 3.4 0l8.3 14.4A2 2 0 0 1 20.3 21H3.7A2 2 0 0 1 2 18L10.3 3.6Z" fill="#E1AD01" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M12 9v5.2" stroke="#111" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="12" cy="17.4" r="1.4" fill="#111" />
      </svg>
    </span>
  );
}

function memoRow<T extends { e: Entry; cols?: readonly Status[]; call?: HamalCall; leaving?: boolean; entering?: boolean; incoming?: boolean; sms?: boolean }>(C: React.FC<T>) {
  return memo(C, (a, b) => a.e === b.e && a.leaving === b.leaving && a.entering === b.entering && a.incoming === b.incoming && a.cols === b.cols && a.call === b.call && a.sms === b.sms);
}

/** צג השמירה: ענן עם ✓ (נשמר / מעודכן), עם נקודות (שומר…), או עם ✕ אדום (לא נשמר / אין חיבור) */
function SyncMark({ text, err }: { text: string; err?: boolean }) {
  const st = err ? 'err' : /…$/.test(text) ? 'busy' : 'ok';
  return (
    <span className={'sync-mark ' + st} role="status" aria-live="polite" title={text}>
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5Z" />
        {st === 'ok' && <path d="m9.2 13.6 2.1 2.1 3.9-4.1" strokeWidth="2" />}
        {st === 'busy' && <g className="sm-dots" fill="currentColor" stroke="none"><circle cx="9" cy="14" r="1.1" /><circle cx="12" cy="14" r="1.1" /><circle cx="15" cy="14" r="1.1" /></g>}
        {st === 'err' && <path d="m10 11.8 4 4m0-4-4 4" strokeWidth="2" />}
      </svg>
      <span className="sr-only">{text}</span>
      {err && <span className="sm-err">{text}</span>}
    </span>
  );
}

/**
 * מגירת הכפתורים הצפים (כמו הקצה של סמסונג): ידית דקה בקצה השמאלי של המסך; גוררים אותה פנימה (או נוגעים בה) והכפתורים נפתחים.
 * נסגרת בנגיעה בחוץ, בגרירה חזרה, או אחרי בחירת פעולה. בזמן הקלטה נשארת פתוחה.
 */
function FabDock({ children, badges, force }: { children: ReactNode; badges: { check?: number; test?: boolean; rec?: boolean }; force?: boolean }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x0: number; w: number; moved: boolean; was: boolean; h: boolean } | null>(null);
  const shown = open || !!force;
  const handle = useRef<HTMLButtonElement>(null);
  // כל מגע מחוץ למגירה — כולל התחלת גלילה של הרשימה — סוגר אותה (והמגע ממשיך כרגיל)
  useEffect(() => {
    if (!open || force) return;
    const out = (e: Event) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const scroll = () => setOpen(false);
    document.addEventListener('pointerdown', out, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('wheel', scroll, { passive: true });
    return () => { document.removeEventListener('pointerdown', out, true); window.removeEventListener('scroll', scroll, true); window.removeEventListener('wheel', scroll); };
  }, [open, force]);
  const setX = (dx: number | null) => {
    const el = panel.current, h = handle.current; if (!el) return;
    const fogs = el.querySelectorAll<HTMLElement>('.dock-fog');
    if (dx === null) { el.style.transition = ''; el.style.transform = ''; if (h) { h.style.transition = ''; h.style.opacity = ''; } fogs.forEach((f) => { f.style.transition = ''; f.style.opacity = ''; }); return; }
    const t = Math.min(0, -el.offsetWidth + dx);
    el.style.transition = 'none'; el.style.transform = `translateX(${t}px)`;
    const prog = 1 + t / el.offsetWidth;
    if (h) { h.style.transition = 'none'; h.style.opacity = String(Math.max(0, 1 - prog * 1.6)); }
    fogs.forEach((f) => { f.style.transition = 'none'; f.style.opacity = String(Math.min(1, prog * 3)); });   // הערפל מופיע מיד עם תחילת הגרירה   // הידית נעלמת ככל שהמגירה נפתחת
  };
  const down = (ev: React.PointerEvent) => {
    if ((ev.target as HTMLElement).closest('button:not(.dock-handle)')) return;   // גרירה מתחילה בידית או ברקע הערפל, לא על כפתור
    drag.current = { x0: ev.clientX, w: panel.current?.offsetWidth || 120, moved: false, was: shown, h: !!(ev.target as HTMLElement).closest('.dock-handle') }; (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
  };
  const move = (ev: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = ev.clientX - d.x0;
    if (Math.abs(dx) > 6) d.moved = true;
    if (d.moved) setX(d.was ? d.w + dx : dx);   // הפאנל עוקב אחרי האצבע
  };
  const up = (ev: React.PointerEvent) => {
    const d = drag.current; drag.current = null; if (!d) return;
    const dx = ev.clientX - d.x0;
    setX(null);
    if (!d.moved) { if (d.h) setOpen(!d.was); return; }
    setOpen(d.was ? dx > -d.w / 3 : dx > d.w / 3);
  };
  return (
    <div className={'dock' + (shown ? ' open' : '')}>
      <div className="dock-panel" ref={panel} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setX(null); }}>
        <div className="dock-fog col" aria-hidden="true" /><div className="dock-fog" aria-hidden="true" />
        <div className="fabs dock-items" aria-hidden={!shown} inert={!shown}
          onClick={(e) => { if (!(e.target as HTMLElement).closest('[data-keep]')) setOpen(false); }}>
          {children}
        </div>
        <button type="button" ref={handle} className={'dock-handle' + (badges.rec ? ' rec' : badges.check ? ' look' : '')} aria-label={shown ? 'סגירת תפריט הכפתורים' : badges.check ? `פתיחת תפריט הכפתורים — ${badges.check} לבדיקה` : 'פתיחת תפריט הכפתורים'} aria-expanded={shown} tabIndex={shown ? -1 : 0} />
      </div>
    </div>
  );
}

/** מצב בדיקה בלחיצה (למנהל): מוציא את כל ההודעות רק למספר הבדיקה. בלי להיכנס לניהול */
function TestModeButton({ on: real, reload }: { on: boolean; reload: () => void }) {
  const { toast, dialog } = useUi();
  const KEY = 'bk_test_phone';
  // המתג זז מיד בלחיצה (נוחות); בפועל המצב משתנה רק באישור — ביטול או שגיאה מחזירים אותו
  const [opt, setOpt] = useState<boolean | null>(null);
  const on = opt ?? real;
  const toggle = async () => {
    setOpt(!real);
    try {
      if (real) {
        if (!(await dialog({ title: 'לכבות מצב בדיקה?', body: <p>מרגע זה הודעות יישלחו לתלמידים באמת.</p>, ok: 'כבה בדיקה' }))) return;
        await api('/api/admin/sms-settings', { body: { testOff: true } });
        toast('מצב בדיקה כבוי — הודעות יישלחו לתלמידים');
      } else {
        const box: { v: string } = { v: (() => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } })() };
        const ok = await dialog({
          title: 'מצב בדיקה', ok: 'הפעל',
          body: <>
            <p>כל ההודעות (SMS ווואטסאפ) יישלחו רק למספר הזה, לא לתלמידים.</p>
            <input className="search" type="tel" inputMode="tel" autoComplete="off" placeholder="נייד לבדיקה 05X-XXXXXXX" defaultValue={box.v} onChange={(e) => { box.v = e.target.value; }} style={{ width: '100%' }} />
          </>,
        });
        if (!ok) return;
        await api('/api/admin/sms-settings', { body: { testPhone: box.v } });
        try { localStorage.setItem(KEY, box.v.trim()); } catch {}
        toast('מצב בדיקה פעיל — הודעות יישלחו רק למספר הבדיקה');
      }
      await reload();
    } catch (e) { toast(errMsg(e)); }
    finally { setOpt(null); }
  };
  return (
    <button type="button" role="switch" data-keep className={'test-sw' + (on ? ' on' : '')} aria-checked={on} aria-label="מצב בדיקה" title={on ? 'מצב בדיקה פעיל — לחיצה לכיבוי' : 'מצב בדיקה כבוי — לחיצה להפעלה'} onClick={toggle}>
      <span className="test-track" aria-hidden="true"><span className="test-knob" /></span>
      <span className="test-lbl">מצב בדיקה</span>
    </button>
  );
}

function NoAnswerButton({ rv, count }: { rv: ReviewState; count: number }) {
  const sms = useSms(rv);
  return (<>
    <ScheduledChip rv={rv} />
    <AsyncButton className="btn sendb na-send" busyText="שולח…" disabled={!count} onClick={() => sms('noanswer', count)}
      aria-label={`שליחה ל-${count} תלמידים שלא ענו (וואטסאפ, ומי שאין לו — SMS)`}>
      <span className="na-dots" aria-hidden="true"><SendDot k="wa" /><SendDot k="sms" /></span><b>{count}</b><span className="na-tag" aria-hidden="true"><span className="na-warn">⚠</span><small>לא ענה</small></span>
    </AsyncButton>
  </>);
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
      <EmergencyFab />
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
