'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSoftOverscroll } from '../ui/overscroll';
import { WhenDialog } from '../ui/when';
import { COUNT_OPTIONS, isLandscape, parseCount, PrintReport, REPORTS, type PrintCount, type PrintData } from '../ui/printReport';

type Review = {
  id: number; number: number; date_heb: string; time: string; type: string; total: number;
  chaser: number; nirsham: number; bishuv: number; lo_ana: number; pct: number | null; passed: boolean | null; test?: boolean;
};
type Data = { reviews: Review[]; rows: { id: string; last: string; first: string; statuses: string[]; notes: string[]; out?: boolean[] }[]; zman: string };
type Card = { kind: 'review'; col: number; last?: boolean } | { kind: 'student'; id: string; name: string }
  | { kind: 'note'; id: string; name: string; col: number; status: string; note: string } | { kind: 'print' };

const typeLabel = (t: string) => t.replace(/^חיצונית/, 'אמת').replace(/^פנימית$/, 'פנימית');
const pct = (p: number | null) => (p === null || p === undefined ? '' : `${Math.round(p * 1000) / 10}%`);

const SUMMARY: [string, (r: Review) => React.ReactNode][] = [
  ['מס׳ ביקורת', (r) => r.number], ['תאריך', (r) => r.date_heb], ['שעה', (r) => r.time], ['סוג', (r) => typeLabel(r.type)],
  ['מס׳ תלמידים', (r) => r.total], ['חסר', (r) => r.chaser], ['נרשם', (r) => r.nirsham], ['בישוב', (r) => r.bishuv],
  ['לא ענה', (r) => r.lo_ana], ['אחוז נוכחות', (r) => pct(r.pct)],
  ['עובר/נכשל', (r) => (r.passed === null ? '' : r.passed ? <span className="pass">✓ עובר</span> : <span className="fail">✗ נכשל</span>)],
];

/** מסך ראש הישיבה (וגם לשונית "תוצאות"): למעלה — הביקורת האחרונה; מתחת — תופעות חוזרות ב-N הביקורות האחרונות (או מתחילת הזמן),
 *  עם לשונית "טבלה" לטבלה המלאה. צפייה בלבד.
 *  embedded: בתוך אפליקציית המזכירות — בלי התראות ובקשות של ראש הישיבה; onDelete: מחיקת ביקורת (מנהלים) */
/* הבחירות בבוררים (וסימון "החלונית כבר הוצגה") נזכרות חצי שעה מהבחירה האחרונה, ורק עד שסוגרים את האפליקציה.
   אחרי חצי שעה — גם אם האפליקציה פתוחה — הכול מתאפס והחלוניות קופצות שוב */
const MEM_MS = 30 * 60 * 1000;
function memClear() { try { Object.keys(sessionStorage).filter((k) => k.startsWith('bk_rosh_')).forEach((k) => sessionStorage.removeItem(k)); } catch {} }
function memExpired() { try { const t = Number(sessionStorage.getItem('bk_rosh_at')); return !!t && Date.now() - t > MEM_MS; } catch { return false; } }
function memGet(k: string) { if (memExpired()) memClear(); try { return sessionStorage.getItem(k); } catch { return null; } }
function memSet(k: string, v: string) { try { sessionStorage.setItem(k, v); sessionStorage.setItem('bk_rosh_at', String(Date.now())); } catch {} }

export default function RoshView({ token, embedded = false, onDelete }: { token: string; embedded?: boolean; onDelete?: (r: { id: number; number: number; date_heb: string; total: number }) => Promise<boolean> }) {
  useSoftOverscroll(); // רענון במשיכה (של כרום) בראש הדף
  const [win, setWin] = useState<Win>(5);          // כמה ביקורות אחרונות (או מתחילת הזמן)
  const [tab, setTab] = useState<string>(BOTH);   // ברירת מחדל: "חסר + לא ענה" (בביקורת אמת — חסר)
  const [ready, setReady] = useState(false);
  // חצי שעה בלי בחירה חדשה — מאפסים גם בתוך האפליקציה (הכרטיסים נבנים מחדש, החלוניות יקפצו שוב)
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      if (!memExpired()) return;
      memClear();
      setWin(5); setTab(BOTH); setRepWin(5); setFold(null); setEpoch((e) => e + 1);
    }, 30000);
    return () => clearInterval(t);
  }, []);
  // הבחירה האחרונה נזכרת במכשיר (נקראת אחרי הטעינה, כדי שהשרת והדפדפן יציגו אותו דבר)
  useEffect(() => {
    try { const v = memGet('bk_rosh_win'); if (v === 'zman') setWin('zman'); else if (Number(v) >= 1 && Number(v) <= 30) setWin(Number(v)); } catch {}
    try { const t = memGet('bk_rosh_tab'); if (t && (t === TABLE || t === BOTH || ORDER.includes(t))) setTab(t); } catch {}
    setReady(true);
  }, []);
  const pickWin = (w: Win) => { setWin(w); try { memSet('bk_rosh_win', String(w)); } catch {} };
  // "תופעות חוזרות": בורר משלו לכמה ביקורות אחורה
  const [repWin, setRepWin] = useState<Win>(5);
  useEffect(() => { try { const v = memGet('bk_rosh_rep_win'); if (v === 'zman') setRepWin('zman'); else if (Number(v) >= 1 && Number(v) <= 30) setRepWin(Number(v)); } catch {} }, []);
  const pickRepWin = (w: Win) => { setRepWin(w); try { memSet('bk_rosh_rep_win', String(w)); } catch {} };
  const pickTab = (t: string) => { setTab(t); try { memSet('bk_rosh_tab', t); } catch {} };
  // שני כרטיסים מתקפלים — אחד פתוח בכל פעם; כפתור צף מעביר לשני
  const [fold, setFold] = useState<FoldKey | null>(null);
  // כרטיס פתוח: "חזור" סוגר אותו (אחרי החלונות שמעליו — רמה נמוכה יותר)
  useSheet(() => setFold(null), -1, fold !== null, false);
  // הנפשה רק בזמן פתיחה / סגירה / מעבר — לא בכניסה למסך ולא בחישוב הגודל
  const [anim, setAnim] = useState(false);
  const animT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstFold = useRef(true);
  useEffect(() => {
    if (firstFold.current) { firstFold.current = false; return; }
    setAnim(true);
    if (animT.current) clearTimeout(animT.current);
    animT.current = setTimeout(() => setAnim(false), 700);
  }, [fold]);
  const toggle = (k: FoldKey) => setFold((f) => (f === k ? null : k));
  const jump = (k: FoldKey) => {
    setFold(k);
    // הכרטיס הקודם מתקפל בהנפשה והגבהים זזים — לכן עוקבים אחרי ראש הכרטיס שנפתח עד שההנפשה נגמרת,
    // כך שבסוף רואים את ראש הכרטיס (ולא את אמצע הרשימה)
    const t0 = performance.now();
    const follow = () => {
      const el = document.getElementById('fold-' + k);
      if (!el) return;
      const off = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      const y = el.getBoundingClientRect().top + window.scrollY - off;
      const now = performance.now() - t0;
      // תחילה תנועה רכה אל המקום, ואחר כך נצמדים אליו
      window.scrollTo(0, now < 250 ? window.scrollY + (y - window.scrollY) * 0.35 : y);
      if (now < 700) requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
  };
  const [base, setBase] = useState<Data | null>(null);   // 30 הביקורות האחרונות
  const [zdata, setZdata] = useState<Data | null>(null); // מתחילת הזמן
  const [card, setCard] = useState<Card | null>(null);

  // כרטיס (ביקורת / תלמיד / הדפסה): "חזור" בטלפון סוגר אותו — מטופל ב-useSheet לכל חלון
  const openCard = (c: Card) => setCard(c);
  const closeReview = useCallback(() => setCard(null), []);
  const [err, setErr] = useState('');
  const reqs = useRoshRequests(token);
  const [ask, setAsk] = useState<{ mode: 'create' } | { mode: 'repropose'; req: Req } | null>(null);

  const get = useCallback(async (n: string) => {
    const res = await fetch(`/api/rosh/${token}?n=${n}`, { cache: 'no-store' });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || 'שגיאה');
    return j as Data;
  }, [token]);
  const load = useCallback(async () => {
    try {
      const [b, z] = await Promise.all([get('streak'), win === 'zman' || repWin === 'zman' ? get('zman') : Promise.resolve(null)]);
      setBase(b); setZdata(z); setErr('');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }, [get, win, repWin]);

  useEffect(() => {
    if (!ready) return;
    load();
    // נתונים עדכניים בכל רגע: רענון כשחוזרים למסך וכל שתי דקות
    const t = setInterval(() => { if (!document.hidden) load(); }, 120_000);
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [load, ready]);

  // כותרת הכרטיס הפתוח נעוצה בראש המסך — מתחת לכותרת של האפליקציה (כשהמסך בתוך האפליקציה)
  const [stick, setStick] = useState(0);
  const [navH, setNavH] = useState(0);
  useEffect(() => {
    const m = () => {
      const h = embedded ? document.querySelector('header.top') : null; setStick(h ? Math.round(h.getBoundingClientRect().height) : 0);
      const nav = document.querySelector('nav.tabs'); setNavH(nav ? Math.round(nav.getBoundingClientRect().height) : 0);
    };
    m(); addEventListener('resize', m);
    return () => removeEventListener('resize', m);
  }, [embedded]);
  // שני הכרטיסים הסגורים ממלאים בדיוק את המסך — בלי גלילה (בטלפון ובמחשב)
  const foldsRef = useRef<HTMLDivElement>(null);
  const [foldH, setFoldH] = useState(0);
  const [foldOff, setFoldOff] = useState(0);   // ריווח מעל הריבועים — כדי שיהיו באמצע המקום הפנוי
  const offRef = useRef(0); offRef.current = foldOff;
  const hasBase = !!base?.reviews.length;
  useEffect(() => {
    const m = () => {
      const el = foldsRef.current;
      if (!el) return;
      // הקצה התחתון של המקום הפנוי: מעל סרגל הלשוניות, ובלי שהריווחים שמתחת לכרטיסים יגרמו לגלילה
      let below = parseFloat(getComputedStyle(el).paddingBottom) || 0;
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const cs = getComputedStyle(p); below += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      }
      const nav = document.querySelector('nav.tabs');
      const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight;
      const limit = Math.min(window.innerHeight - below, navTop - 12);
      const top = el.getBoundingClientRect().top + (parseFloat(getComputedStyle(el).paddingTop) || 0) - offRef.current;
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      // לפי מיקום בראש הדף (גם אם גללו)
      // מסגרת הכרטיס (מעבר לגובה הכפתור שבתוכו)
      // מסגרת הריבוע: 2px מכל צד. (מדידה של הכרטיס באמצע הנפשת סגירה נתנה ריבועים קטנים מדי)
      const frame = 4;
      // באותו גודל של ריבועי "ביקורת חדשה" במסך הביקורת: שליש מהמקום הפנוי (ולא יותר מהרוחב)
      const sq = Math.min(el.clientWidth - 24, (limit - (top + window.scrollY) - gap * 2) / 3);
      const h = Math.max(84, Math.floor(sq) - frame);
      setFoldH(h);
      // באמצע הגובה הפנוי (שני ריבועים + רווח ביניהם)
      setFoldOff(Math.max(0, Math.floor((limit - (top + window.scrollY) - 2 * (h + frame) - gap) / 2)));
    };
    m();
    addEventListener('resize', m);
    // גם כשמשהו מעל הכרטיסים משנה גובה (כותרת, בקשות, התראות)
    const ro = new ResizeObserver(m);
    document.querySelectorAll('header.top, .rosh-top').forEach((e) => ro.observe(e));
    return () => { removeEventListener('resize', m); ro.disconnect(); };
  }, [hasBase, stick, fold]);
  const view: Data | null = win === 'zman' ? zdata : base && sliceData(base, win);
  const repView: Data | null = repWin === 'zman' ? zdata : base && sliceData(base, repWin);
  const cardData = card && 'last' in card && card.last ? base : view;
  const student = (id: string, name: string) => openCard({ kind: 'student', id, name });
  return (
    <div className={'rosh' + (embedded ? ' embedded' : '')} style={{ '--stick': stick + 'px', '--navh': navH + 'px' } as React.CSSProperties}>
      {/* בממשק המזכירות יש כבר כותרת לאפליקציה — כאן בלי כותרת נוספת; אצל ראש הישיבה כותרת קטנה בלבד */}
      {!embedded && (
        <header className="rosh-top slim">
          <h1>תוצאות ביקורת נוכחות</h1>
          <RequestsStrip reqs={reqs} onPick={(r) => setAsk({ mode: 'repropose', req: r })} />
        </header>
      )}

      {err ? <div className="empty">{err}</div>
        : !base ? <div className="loading">טוען…</div>
        : !base.reviews.length ? <div className="empty">אין ביקורות סגורות.</div>
        : (
          <>
            <div key={epoch} ref={foldsRef} className={'folds' + (fold ? ' has-open' : '') + (foldH ? ' sized' : '') + (anim && foldH ? ' anim' : '')} style={foldH ? { '--fold-closed': foldH + 'px', '--fold-off': foldOff + 'px' } as React.CSSProperties : undefined}>
              <Fold id="last" open={fold === 'last'} onToggle={() => toggle('last')} k="הביקורת" t="האחרונה"
                sub={<>{base.reviews[0].date_heb}{base.reviews[0].pct !== null && <> · <bdi dir="ltr">{pct(base.reviews[0].pct)}</bdi></>}{base.reviews[0].passed !== null && <> <span className={'pmark ' + (base.reviews[0].passed ? 'ok' : 'no')} aria-label={base.reviews[0].passed ? 'עובר' : 'נכשל'}>{base.reviews[0].passed ? '✓' : '✗'}</span></>}</>}>
                <LastReview data={base} onOpen={() => openCard({ kind: 'review', col: 0, last: true })} onStudent={student}
                  win={win} setWin={pickWin} active={fold === 'last'}
                  table={<>
                    {!view ? <div className="loading">טוען…</div>
                      : !view.reviews.length ? <div className="empty">עוד לא נערכו ביקורות בזמן הזה.</div>
                      : <FullTable data={view} onReview={(j) => openCard({ kind: 'review', col: j })} onStudent={student} onNote={(c) => openCard({ kind: 'note', ...c })} />}
                  </>} />
              </Fold>
              <Fold id="rep" open={fold === 'rep'} onToggle={() => toggle('rep')} k="תופעות" t="חוזרות" sub="מי חוזר שוב ושוב">
                {!repView ? <div className="loading">טוען…</div>
                  : <Repeats data={repView} win={repWin} setWin={pickRepWin} tab={tab} setTab={pickTab} onStudent={student} active={fold === 'rep'} />}
              </Fold>
            </div>
            {/* כפתורים צפים קטנים בצד: מעבר לכרטיס השני (רק כשאחד פתוח) + חיפוש היסטוריית תלמיד */}
            <div className="rfabs">
              {fold && (
                <button key={fold} className="rfab small" onClick={() => jump(NEXT_FOLD[fold])} aria-label={fold === 'last' ? 'לתופעות חוזרות' : 'לביקורת האחרונה'}>
                  <span className="rfab-i"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{fold === 'last' ? <path d="M12 5v14m-6-6 6 6 6-6" /> : <path d="M12 19V5m-6 6 6-6 6 6" />}</svg><small>{fold === 'last' ? 'תופעות חוזרות' : 'הביקורת האחרונה'}</small></span>
                </button>
              )}
              <button className="rfab small" onClick={() => openCard({ kind: 'print' })} aria-label="הדפסה">
                <span className="rfab-i"><PrintIcon /><small>הדפסה</small></span>
              </button>
              <button className="rfab" onClick={() => openCard({ kind: 'student', id: '', name: '' })} aria-label="היסטוריית תלמיד">
                <span className="rfab-i"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg><small>היסטוריית תלמיד</small></span>
              </button>
            </div>
          </>
        )}
      {cardData && card?.kind === 'review' && cardData.reviews[card.col] && <ReviewCard data={cardData} col={card.col} onClose={closeReview} onStudent={student}
        onDelete={onDelete && (async () => { const r = cardData.reviews[card.col]; if (await onDelete(r)) { closeReview(); load(); } })} />}
      {ask && (
        <WhenDialog
          title={ask.mode === 'create' ? 'בקשה לבצע ביקורת' : 'בחירת מועד אחר'}
          sub={ask.mode === 'create' ? 'בחרו יום בלוח ושעה — הבקשה תישלח לטלפון של המזכירות' : `המועד הנוכחי: ${ask.req.label}`}
          initial={ask.mode === 'repropose' ? { date: ask.req.ymd, time: ask.req.hhmm } : undefined}
          noteLabel="הערה למזכירות" initialNote={ask.mode === 'repropose' ? ask.req.note : ''}
          submitLabel="שליחת הבקשה"
          onClose={() => setAsk(null)}
          onSubmit={async (w, note) => {
            await reqs.act(ask.mode === 'create' ? { action: 'create', ...w, note } : { action: 'repropose', id: ask.req.id, ...w, note });
            setAsk(null);
            reqs.flash('הבקשה נשלחה למזכירות');
          }} />
      )}
      {card?.kind === 'print' && <PrintCard token={token} initial={win === 'zman' ? 'zman' : Math.min(win, 10)} onClose={closeReview} />}
      {card?.kind === 'student' && base && <StudentHist token={token} data={base} initial={card.id ? { id: card.id, name: card.name } : null} onClose={closeReview} />}
      {view && card?.kind === 'note' && view.reviews[card.col] && (
        <NoteCard card={card} review={view.reviews[card.col]} onClose={closeReview}
          onStudent={() => setCard({ kind: 'student', id: card.id, name: card.name })} />
      )}
    </div>
  );
}

/* ---------- סדר הסטטוסים — תמיד כמו במסך ביצוע הביקורת ---------- */

const ORDER = ['נוכח', 'בישוב', 'חסר', 'לא ענה', 'נרשם'];
const TABLE = 'טבלה';
const isReal = (type: string) => type.startsWith('חיצונית');
// בביקורת אמת אין "בישוב" ו"לא ענה"
// "חסר + לא ענה": לשונית נוספת שסופרת את שניהם יחד (בביקורת פנימית)
const BOTH = 'חסר + לא ענה';
const tabLabel = (st: string) => (st === BOTH ? 'חסר +\nלא ענה' : st);
const isSt = (s: string, key: string) => (key === BOTH ? s === 'חסר' || s === 'לא ענה' : s === key);
const statusesFor = (types: string[]) => types.every(isReal) ? ORDER.filter((s) => s !== 'בישוב' && s !== 'לא ענה') : [...ORDER.slice(0, 4), BOTH, ...ORDER.slice(4)];
const stCls: Record<string, string> = { 'נוכח': 'p', 'בישוב': 'b', 'חסר': 'c', 'לא ענה': 'l', [BOTH]: 'cl', 'נרשם': 'n' };

type Win = number | 'zman';
function sliceData(d: Data, n: number): Data {
  return { ...d, reviews: d.reviews.slice(0, n), rows: d.rows.map((r) => ({ ...r, statuses: r.statuses.slice(0, n), notes: r.notes.slice(0, n), out: r.out?.slice(0, n) })) };
}

/** לשוניות בסגנון כרום: הלשונית הנבחרת "נפתחת" אל התוכן שמתחתיה */
function ChromeTabs({ tabs, cur, onPick, label }: { tabs: { key: string; label: string; n?: number }[]; cur: string; onPick: (k: string) => void; label: string }) {
  // כשהשורה נעוצה בראש המסך (בגלילה) — מציירים מתחתיה את הקו הכחול, כי המסגרת של התוכן כבר גללה למעלה
  const ref = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const cs = getComputedStyle(el);
      setStuck(cs.position === 'sticky' && el.getBoundingClientRect().top <= parseFloat(cs.top) + 1);
    };
    check();
    addEventListener('scroll', check, { passive: true }); addEventListener('resize', check);
    return () => { removeEventListener('scroll', check); removeEventListener('resize', check); };
  }, []);
  return (
    <div ref={ref} className={'ctabs' + (stuck ? ' stuck' : '')} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={cur === t.key} className={'ct-' + (stCls[t.key] || 'x')} onClick={() => onPick(t.key)}>
          {t.label}{t.n !== undefined ? <span>{t.n}</span>
            : <span className="ct-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10" /></svg></span>}
        </button>
      ))}
    </div>
  );
}

/** כרטיס מתקפל: כפתור גדול; לחיצה פותחת (ומקפלת) בהנפשה */
/** כרטיס מתקפל. סגור — ריבוע כמו כפתורי "ביקורת חדשה" (מילה קטנה למעלה, מילה גדולה, שורת משנה); פתוח — כותרת-כפתור */
function Fold({ id, open, onToggle, k, t, sub, children }: { id: string; open: boolean; onToggle: () => void; k: string; t: string; sub: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={'fold-' + id} className={'fold' + (open ? ' open' : '')}>
      <button className="fold-h" aria-expanded={open} onClick={onToggle} aria-label={`${k} ${t}`}>
        <span className="fold-k">{k}</span>
        <span className="fold-t">{t}</span>
        <span className="fold-s">{sub}</span>
        {open && <svg className="fold-up" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>}
      </button>
      <div className="fold-body" inert={!open}><div className="fold-in">{children}</div></div>
    </section>
  );
}

/* ---------- כותרת שהיא בעצמה הבוררים: [סטטוס ▾] · [כמה ביקורות ▾] ---------- */

type Opt = { key: string; label: string; n?: number };
const winText = (w: Win) => (w === 'zman' ? 'מתחילת הזמן' : w === 1 ? 'רק הביקורת האחרונה' : `${w} ביקורות אחורה`);


/** כפתור בכותרת שנראה כמו בורר — לחיצה פותחת את החלונית */
function TBtn({ text, label, onClick }: { text: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="tsel" aria-label={`${label}: ${text}`} onClick={onClick}>
      <span className="tsel-v">{text}</span>
      <svg className="tsel-c" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
  );
}

/** הדרכה: כל המסך מתכסה בלבן חוץ מהכפתורים, הערה בכתב יד עם חיצים שמצביעים עליהם — נעלמת רק באישור */
const SPOT_TEXT = 'שימו לב: אפשר ללחוץ על הכפתורים האלה ולשנות את הסינון בכל רגע';
function SpotNote({ onAck }: { onAck: () => void }) {
  type R = { x: number; y: number; w: number; h: number };
  const [rects, setRects] = useState<R[]>([]);
  const [p, setP] = useState(0);   // 0 = פתוח; עולה ל-1 בזמן ההיעלמות
  const closing = useRef(false);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const measure = () => {
      const t = document.querySelector('.rtitle.spot');
      if (!t) return;
      setRects([...t.querySelectorAll('.tsel')].map((b) => { const q = b.getBoundingClientRect(); return { x: q.left - 5, y: q.top - 5, w: q.width + 10, h: q.height + 10 }; }));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => { document.body.style.overflow = prev; window.removeEventListener('resize', measure); };
  }, []);
  // היעלמות: ה"חורים" סביב הכפתורים מתרחבים כגלים והלבן נמוג — המבט נשאר על הכפתורים
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    const btns = [...document.querySelectorAll('.rtitle.spot .tsel')];
    btns.forEach((b) => b.classList.add('spot-pop'));   // הכפתורים "קופצים" קלות כשהלבן נמוג
    const t0 = performance.now(), D = 700;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / D);
      setP(k);
      if (k < 1) requestAnimationFrame(tick); else { btns.forEach((b) => b.classList.remove('spot-pop')); onAck(); }
    };
    requestAnimationFrame(tick);
  };
  const W = typeof window === 'undefined' ? 400 : window.innerWidth, H = typeof window === 'undefined' ? 800 : window.innerHeight;
  const e = 0;
  const fade = Math.min(1, p / 0.55);   // הלבן נמוג בחצי הראשון; הטבעות והקפיצה ממשיכות
  const ring = (d: number) => { const k = Math.max(0, Math.min(1, (p - d) / (1 - d))); return { grow: 4 + k * 26, op: k === 0 ? 0 : (1 - k) * 0.85 }; };
  const holes = rects.map((r) => {
    const x = r.x - e, y = r.y - e, w = r.w + 2 * e, h = r.h + 2 * e, c = Math.min(12 + e, w / 2, h / 2);
    return `M${x + c} ${y}h${w - 2 * c}a${c} ${c} 0 0 1 ${c} ${c}v${h - 2 * c}a${c} ${c} 0 0 1 -${c} ${c}h${-(w - 2 * c)}a${c} ${c} 0 0 1 -${c} -${c}v${-(h - 2 * c)}a${c} ${c} 0 0 1 ${c} -${c}Z`;
  }).join('');
  const bottom = rects.length ? Math.max(...rects.map((r) => r.y + r.h)) : 120;
  // חץ: מניחים אותו במקום פנוי ליד הכפתור (שמאל / ימין / מתחת / מעל) — אף פעם לא על כפתור
  const AW = 50, AH = 40, GAP = 6;
  const hits = (bx: number, by: number) => bx < 4 || by < 4 || bx + AW > W - 4 || by + AH > H - 4 ||
    rects.some((o) => bx < o.x + o.w + 4 && bx + AW > o.x - 4 && by < o.y + o.h + 4 && by + AH > o.y - 4);
  const arrows = rects.map((r) => {
    const cy = r.y + r.h / 2 - AH / 2, cx = r.x + r.w / 2 - AW / 2;
    const opts = [
      { x: r.x - AW - GAP, y: cy, tf: '' },                      // משמאל, מצביע ימינה
      { x: r.x + r.w + GAP, y: cy, tf: 'scaleX(-1)' },          // מימין, מצביע שמאלה
      { x: cx, y: r.y + r.h + GAP, tf: 'rotate(-90deg)' },      // מתחת, מצביע למעלה
      { x: cx, y: r.y - AH - GAP, tf: 'rotate(90deg)' },        // מעל, מצביע למטה
    ];
    return opts.find((o) => !hits(o.x, o.y)) || null;
  });
  return createPortal(
    <>
      <div className="spot-bg" role="dialog" aria-modal="true" aria-label="הסבר קצר" style={{ opacity: 1 - fade, ...(rects.length ? { clipPath: `path(evenodd, 'M0 0H${W}V${H}H0Z${holes}')` } : {}) }} />
      {p > 0 && rects.map((r, i) => [0, 0.18].map((d, j) => { const g = ring(d); return (
        <div key={i + '-' + j} className="spot-ring" style={{ left: r.x + 5 - g.grow, top: r.y + 5 - g.grow, width: r.w - 10 + 2 * g.grow, height: r.h - 10 + 2 * g.grow, opacity: g.op }} />
      ); }))}
      <div style={{ position: 'relative', zIndex: 91, opacity: Math.max(0, 1 - p * 2.2), pointerEvents: p ? 'none' : undefined }}>
        {arrows.map((o, i) => o && (
          <svg key={i} className="spot-arr" style={{ top: o.y, left: o.x, transform: o.tf || undefined }} viewBox="0 0 54 44" width={AW} height={AH} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 34C14 10 30 8 48 20" /><path d="M36 8 49 20 33 28" />
          </svg>
        ))}
        <div className="spot-note" style={{ top: bottom + 40 }}>
          <p aria-label={SPOT_TEXT}>{[...SPOT_TEXT].map((ch, i) => <span key={i} className="spot-ch" aria-hidden="true" style={{ animationDelay: `${300 + i * (1900 / SPOT_TEXT.length)}ms` }}>{ch}</span>)}</p>
          <button className="btn solid spot-ok" onClick={close} autoFocus>אישור</button>
        </div>
      </div>
    </>,
    document.body,
  );
}

function PickTitle({ title, view, views, onView, win, onWin, fixed, count, flash, onAck }: {
  title: string; view: string; views: Opt[]; onView: (k: string) => void; win?: Win; onWin?: (w: Win) => void; fixed?: string; count?: string; flash: boolean; onAck?: () => void;
}) {
  const [edit, setEdit] = useState<'view' | 'win' | null>(null);
  const curLabel = (views.find((o) => o.key === view) || views[0])?.label || view;
  return (
    <div className={'rtitle ct-' + (stCls[view] || 'x') + (flash ? ' spot' : '')}>
      <TBtn label="מה להציג" text={curLabel} onClick={() => setEdit('view')} />
      <span className="dot">·</span>
      {onWin && win !== undefined ? <TBtn label="כמה ביקורות אחורה" text={winText(win)} onClick={() => setEdit('win')} /> : <span className="tfix">{fixed}</span>}
      {edit && <IntroPick title={title} only={edit} views={views} view={view} win={win ?? 5} needsWin={() => false}
        onDone={(v, w) => { setEdit(null); if (edit === 'view') onView(v); else onWin?.(w); }} />}
      {count && <span className="rtitle-n">{count}</span>}
      {flash && <SpotNote onAck={() => onAck?.()} />}
    </div>
  );
}

/** בכניסה הראשונה לכרטיס: חלונית ששואלת מה להציג וכמה ביקורות אחורה.
 *  הבחירות נזכרות חצי שעה / עד שסוגרים את האפליקציה (memGet / memSet) */
function useIntro(id: string, active: boolean) {
  const [show, setShow] = useState(false);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!active) return;
    try { if (!memGet('bk_rosh_intro2_' + id)) setShow(true); } catch { /* בלי אחסון — לא מציגים */ }
  }, [active, id]);
  const done = () => {
    setShow(false);
    try { memSet('bk_rosh_intro2_' + id, '1'); } catch {}
    setFlash(true);   // נשאר עד שלוחצים אישור — בקצב של המשתמש
  };
  return { show, flash, done, ack: () => setFlash(false) };
}

function IntroPick({ title, views, view, win, needsWin, onDone, only, zmanLabel = 'מתחילת הזמן' }: {
  title: string; views: Opt[]; view: string; win: Win; needsWin: (v: string) => boolean; onDone: (v: string, w: Win) => void;
  only?: 'view' | 'win'; zmanLabel?: string;
}) {
  const [v, setV] = useState(view);
  const [w, setW] = useState<Win>(win);
  const [step, setStep] = useState(only === 'win' ? 1 : 0);
  const [lastN, setLastN] = useState(win === 'zman' ? 5 : win);
  useSheet(() => onDone(v, w), 1);
  const two = !only && needsWin(v);
  return createPortal(
    <div className="rcard-bg center" onClick={(e) => { if (e.target === e.currentTarget) onDone(v, w); }}>
      <section className="rnote rintro" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {two && <div className="rintro-steps" aria-hidden="true"><i className={step === 0 ? 'on' : ''} /><i className={step === 1 ? 'on' : ''} /></div>}
        {step === 0 ? <>
          <p className="rintro-q">מה להציג?</p>
          <div className="rintro-list" role="radiogroup">
            {views.map((o) => (
              <button key={o.key} type="button" role="radio" aria-checked={v === o.key} className={'ct-' + (stCls[o.key] || 'x')} onClick={() => setV(o.key)}>
                <span className="ri-dot" />{o.label}{o.n !== undefined && <small>{o.n}</small>}
              </button>
            ))}
          </div>
        </> : <>
          <p className="rintro-q">כמה ביקורות אחורה?</p>
          <div className={'rintro-range' + (w === 'zman' ? ' off' : '')}>
            <b>{w === 'zman' ? zmanLabel : winText(w)}</b>
            <input type="range" min={1} max={30} value={lastN} aria-label="כמה ביקורות אחורה" style={{ '--p': `${((lastN - 1) / 29) * 100}%` } as React.CSSProperties}
              onChange={(e) => { const n = Number(e.target.value); setLastN(n); setW(n); }} />
            <div className="rintro-ends"><span>רק האחרונה</span><span>30 אחורה</span></div>
          </div>
          <button type="button" className="rintro-zman" aria-pressed={w === 'zman'} onClick={() => setW(w === 'zman' ? lastN : 'zman')}>{zmanLabel}</button>
        </>}
        {!only && <p className="rintro-note">אפשר לשנות בכל רגע מהכותרת</p>}
        <div className="rintro-btns">
          {step === 1 && !only && <button className="btn rintro-back" onClick={() => setStep(0)}>חזרה</button>}
          {two && step === 0
            ? <button className="btn solid rintro-ok" onClick={() => setStep(1)}>הבא</button>
            : <button className="btn solid rintro-ok" onClick={() => onDone(v, w)}>הצג</button>}
        </div>
      </section>
    </div>,
    document.body
  );
}

/* ---------- הביקורת האחרונה ---------- */

function LastReview({ data, onOpen, onStudent, table, win, setWin, active }: {
  data: Data; onOpen: () => void; onStudent: (id: string, name: string) => void; table: React.ReactNode; win: Win; setWin: (w: Win) => void; active: boolean;
}) {
  const r = data.reviews[0];
  const sts = statusesFor([r.type]);
  const people = data.rows.filter((row) => !row.out?.[0]).map((row) => ({ id: row.id, name: `${row.last} ${row.first}`, s: row.statuses[0] || 'נוכח', note: row.notes[0] }));
  const [tab, setTab] = useState(TABLE);
  useEffect(() => { try { const t = memGet('bk_rosh_last_tab2'); if (t) setTab(t); } catch {} }, []);
  const pick = (t: string) => { setTab(t); try { memSet('bk_rosh_last_tab2', t); } catch {} };
  const cur = tab === TABLE || sts.includes(tab) ? tab : TABLE;
  const list = people.filter((p) => isSt(p.s, cur));
  const views: Opt[] = [{ key: TABLE, label: 'טבלה' }, ...sts.map((st) => ({ key: st, label: st, n: people.filter((p) => isSt(p.s, st)).length }))];
  const intro = useIntro('last', active);
  return (
    <>
      {intro.show && <IntroPick title="הביקורת האחרונה" views={views} view={cur} win={win} needsWin={(v) => v === TABLE}
        onDone={(v, w) => { pick(v); setWin(w); intro.done(); }} />}
      <div className="rpill-row">
        <button className="rpill" onClick={onOpen} title="לכל הפרטים">
          <b>#{r.number}</b> · {typeLabel(r.type)} · {r.date_heb} · {r.time}
          {r.pct !== null && <> · <bdi dir="ltr">{pct(r.pct)}</bdi></>}
          {r.passed !== null && <> · {r.passed ? '✓ עובר' : '✗ נכשל'}</>}
          {r.test && ' · בדיקה'}
        </button>
      </div>
      <div className="tcard">
      <PickTitle title="הביקורת האחרונה" view={cur} views={views} onView={pick} flash={intro.flash} onAck={intro.ack}
        {...(cur === TABLE ? { win, onWin: setWin } : { fixed: 'הביקורת האחרונה', count: `${list.length} תלמידים` })} />
      {cur === TABLE ? <div className="tpanel ctable">{table}</div> : <ul className="tpanel rcard-list" key={cur}>
        {list.length ? list.map((p) => (
          <li key={p.id} className={p.note ? 'has-note' : undefined}>
            <button className="nm sname" onClick={() => onStudent(p.id, p.name)}>{p.name}</button>
            <span className={'st-tag ct-' + (stCls[p.s] || 'x')}>{p.s}</span>
            {p.note && <span className="nt">{p.note}</span>}
          </li>
        )) : <li className="empty-li">אין תלמידים בסטטוס הזה</li>}
      </ul>}
      </div>
    </>
  );
}

/* ---------- הטבלה המלאה: כל התלמידים מול הביקורות ---------- */

type NoteRef = { id: string; name: string; col: number; status: string; note: string };
function FullTable({ data, onReview, onStudent, onNote }: { data: Data; onReview: (j: number) => void; onStudent: (id: string, name: string) => void; onNote: (c: NoteRef) => void }) {
  return (
      <div className="rosh-scroll">
        <table className="ptable rosh-table">
          <thead className="psum">
            {SUMMARY.map(([label, get], li) => (
              <tr key={label}>
                <th className="pname">{label}</th>
                {data.reviews.map((r, j) => (
                  <th key={r.id} className="pcol rcol" onClick={() => onReview(j)}
                    {...(li === 0 ? { role: 'button', tabIndex: 0, 'aria-label': `פרטי ביקורת ${r.number}`, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onReview(j); } } } : {})}>
                    {li === 0 ? <><span className="rlink">{get(r)}</span>{r.test && <span className="tbadge" title="נסגרה במצב בדיקה">בדיקה</span>}</> : get(r)}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {data.rows.map((row, i) => (
              <tr key={i}>
                <td className="pname">
                  <button className="sname" onClick={() => onStudent(row.id, `${row.last} ${row.first}`)}>{row.last} {row.first}</button>
                </td>
                {row.statuses.map((st, j) => {
                  if (row.out?.[j]) return <td key={j} className="pcol out" title="לא היה ברשימה">–</td>;
                  const note = row.notes[j];
                  const name = `${row.last} ${row.first}`;
                  return note
                    ? (
                      // הערה: הסטטוס + "הערה"; לחיצה על המשבצת פותחת את ההערה המלאה
                      <td key={j} className="pcol has-note rnote-cell" role="button" tabIndex={0} aria-label={`${st || 'נוכח'}, יש הערה — לחיצה לקריאה`}
                        onClick={() => onNote({ id: row.id, name, col: j, status: st, note })}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNote({ id: row.id, name, col: j, status: st, note }); } }}>
                        <span className="rnote-in">{st} – <span className="rnote-tag">הערה</span></span>
                      </td>
                    )
                    : <td key={j} className="pcol">{st}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
  );
}

/* ---------- מתחת: תופעות חוזרות ---------- */


function Repeats({ data, win, setWin, tab, setTab, onStudent, active }: {
  data: Data; win: Win; setWin: (w: Win) => void; tab: string; setTab: (t: string) => void; onStudent: (id: string, name: string) => void; active: boolean;
}) {
  const n = data.reviews.length;
  const sts = statusesFor(data.reviews.map((r) => r.type));
  const lists = Object.fromEntries(sts.map((st) => [st, data.rows
    .map((r) => ({ r, ...countOf(r.statuses, r.out, st, n) }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.hits / b.seen - a.hits / a.seen || b.run - a.run || a.r.last.localeCompare(b.r.last, 'he'))]));
  const cur = sts.includes(tab) ? tab : sts.includes(BOTH) ? BOTH : 'חסר';
  const good = cur === 'נוכח';
  // צבע לפי החלק מתוך הביקורות שנספרו: עד חצי צהוב · עד 80% כתום · מעל אדום (בנוכח — ירוק)
  const level = (hits: number, seen: number) => { const f = hits / Math.max(seen, 1); return f > 0.8 ? 4 : f > 0.5 ? 3 : 2; };
  const dots = n;   // נקודה לכל ביקורת שנבחרה (עד 30, בשורות של 10)
  const cnt = lists[cur]?.length ?? 0;
  const views: Opt[] = sts.map((st) => ({ key: st, label: st, n: lists[st].length }));
  const intro = useIntro('rep', active);
  return (
    <>
      {intro.show && <IntroPick title="תופעות חוזרות" views={views} view={cur} win={win} needsWin={() => true}
        onDone={(v, w) => { setTab(v); setWin(w); intro.done(); }} />}
      <div className="tcard">
      <PickTitle title="תופעות חוזרות" view={cur} views={views} onView={setTab} win={win} onWin={setWin} count={`${cnt} תלמידים`} flash={intro.flash} onAck={intro.ack} />
      {!n ? <div className="empty">עוד לא נערכו ביקורות בזמן הזה.</div> : (
        <ul className="tpanel streak-list" key={cur + n}>
          {lists[cur].length ? lists[cur].map(({ r, run, hits, seen }) => (
            <li key={r.id}>
              <span className={'sbadge ' + (good ? 'g' : 'b') + level(hits, seen)} title={`${hits} מתוך ${seen}`}>
                <b>{hits}</b><small>מתוך {seen}</small>
              </span>
              <span className="sname-wrap">
                <button className="sname" onClick={() => onStudent(r.id, `${r.last} ${r.first}`)}>{r.last} {r.first}</button>
                <small className="rosh-sub">
                  {seen < n ? `נספרו ${seen} מתוך ${n} ביקורות` : `${n} ביקורות`}
                  {n > 1 && (run >= 2 ? ` · ${run} ברצף עד האחרונה` : run === 1 ? ' · גם באחרונה' : '')}
                </small>
              </span>
              <span className="sdots" aria-label={`${dots} הביקורות האחרונות, מהחדשה`}>
                {r.statuses.slice(0, dots).map((raw, j) => {
                  if (r.out?.[j]) return <i key={j} className="o" title={`#${data.reviews[j].number} · לא היה ברשימה`} />;
                  const s = stOf(raw);
                  return <i key={j} className={NEUTRAL.has(s) ? 'x' : dotCls[s] || 'x'} title={`#${data.reviews[j].number} · ${s}`} />;
                })}
              </span>
            </li>
          )) : <li className="empty-li">{`אף אחד לא ${good ? 'היה נוכח' : `היה "${cur}"`} ${n === 1 ? 'בביקורת האחרונה' : `ב-${n} הביקורות האחרונות`}`}</li>}
        </ul>
      )}
      {/* מקרא הנקודות — נעוץ בתחתית הכרטיס, תמיד נראה */}
      {lists[cur].length > 0 && (
        <div className="sleg" aria-label="מקרא הנקודות">
          <ul>
            {([['p', 'נוכח'], ['b', 'בישוב'], ['c', 'חסר'], ['l', 'לא ענה'], ['n', 'נרשם'], ['x', 'מילואים וכד׳'], ['o', 'לא היה ברשימה']] as const).map(([c, l]) => (
              <li key={c}><i className={c} />{l}</li>
            ))}
            <li className="sleg-dir">מימין — החדשה</li>
          </ul>
        </div>
      )}
      </div>
    </>
  );
}

/* ---------- כרטיס של ביקורת אחת: פרטים + סינון לפי סטטוס ---------- */

function ReviewCard({ data, col, onClose, onStudent, onDelete }: { data: Data; col: number; onClose: () => void; onStudent: (id: string, name: string) => void; onDelete?: () => void }) {
  const r = data.reviews[col];
  const [tab, setTab] = useState('חסר');
  // תא ריק בטבלה = נוכח; מי שלא היה ברשימה של הביקורת — לא מופיע
  const people = data.rows.filter((row) => !row.out?.[col]).map((row) => ({ id: row.id, name: `${row.last} ${row.first}`, s: row.statuses[col] || 'נוכח', note: row.notes[col] }));
  const sts = statusesFor([r.type]);
  const tabs = [...sts.map((s) => ({ key: s, label: tabLabel(s), n: people.filter((p) => isSt(p.s, s)).length })), { key: 'all', label: 'הכל', n: people.length }];
  const cur = tabs.some((t) => t.key === tab) ? tab : 'חסר';
  const list = cur === 'all' ? people : people.filter((p) => isSt(p.s, cur));
  useSheet(onClose);

  return (
    <div className="rcard-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="rcard" role="dialog" aria-modal="true" aria-label={`ביקורת ${r.number}`}>
        <header className="rcard-h">
          <div>
            <h2>ביקורת #{r.number} · {typeLabel(r.type)}{r.test && <span className="tbadge">מצב בדיקה</span>}</h2>
            <p className="rosh-sub">{r.date_heb} · {r.time} · {r.total} תלמידים</p>
            <p className="rosh-sub nowrap">
              {r.pct !== null && <>נוכחות <bdi dir="ltr">{pct(r.pct)}</bdi></>}
              {r.passed !== null && <>{r.pct !== null && ' · '}{r.passed ? <b className="pass">✓ עובר</b> : <b className="fail">✗ נכשל</b>}</>}
            </p>
          </div>
          <button className="rcard-x" onClick={onClose} aria-label="סגירה">✕</button>
        </header>
        <ChromeTabs label="סטטוס" cur={cur} onPick={setTab} tabs={tabs} />
        <ul className="rcard-list tpanel" key={cur}>
          {list.length ? list.map((p, i) => (
            <li key={i} className={p.note ? 'has-note' : undefined}>
              <button className="nm sname" onClick={() => onStudent(p.id, p.name)}>{p.name}</button>
              <span className={'st' + (p.s === 'נוכח' ? ' ok' : '')}>{p.s}</span>
              {p.note && <span className="nt">{p.note}</span>}
            </li>
          )) : <li className="empty-li">אין תלמידים בקטגוריה הזו</li>}
        </ul>
        {onDelete && <button type="button" className="rcard-del" onClick={onDelete}>מחיקת ביקורת זו מהתוצאות</button>}
      </section>
    </div>
  );
}

/* ---------- היסטוריית תלמיד: חיפוש שם, ואז כל הסטטוסים שלו בביקורות האחרונות ---------- */

type FoldKey = 'last' | 'rep';
const NEXT_FOLD: Record<FoldKey, FoldKey> = { last: 'rep', rep: 'last' };
type HWin = number | 'all';

function StudentHist({ token, data, initial, onClose }: { token: string; data: Data; initial: { id: string; name: string } | null; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<{ id: string; name: string } | null>(initial);
  const [hist, setHist] = useState<Hist | null>(null);
  const [err, setErr] = useState('');
  const [hwin, setHwin] = useState<HWin>(10);
  const [hedit, setHedit] = useState(!!initial);   // נפתח משם של תלמיד — מיד שואלים כמה ביקורות אחורה
  useSheet(onClose);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { try { const v = memGet('bk_rosh_hist_win'); if (v === 'all') setHwin('all'); else if (Number(v) >= 1 && Number(v) <= 30) setHwin(Number(v)); } catch {} }, []);
  const pickHwin = (w: HWin) => { setHwin(w); try { memSet('bk_rosh_hist_win', String(w)); } catch {} };
  useEffect(() => { if (!pick) setTimeout(() => inp.current?.focus({ preventScroll: true }), 250); }, [pick]);
  useEffect(() => {
    if (!pick) return;
    setHist(null); setErr('');
    fetch(`/api/rosh/${token}/student?id=${encodeURIComponent(pick.id)}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'שגיאה'); setHist(j); })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [token, pick]);

  function sheet(body: React.ReactNode) {
    return (
      <div className="rcard-bg histsheet" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <section className="rcard" role="dialog" aria-modal="true" aria-label="היסטוריית תלמיד">{body}</section>
      </div>
    );
  }
  const norm = (t: string) => t.replace(/["'׳״\-]/g, '').replace(/\s+/g, ' ').trim();
  const nq = norm(q);
  const all = data.rows.map((r) => ({ id: r.id, name: `${r.last} ${r.first}`, alt: `${r.first} ${r.last}` }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const found = nq ? all.filter((p) => norm(p.name).includes(nq) || norm(p.alt).includes(nq)).slice(0, 12) : [];
  const choose = (p: { id: string; name: string }) => { setPick(p); setQ(''); setHedit(true); };   // מיד שואלים כמה ביקורות אחורה

  const X = <button className="rcard-x" onClick={onClose} aria-label="סגירה">✕</button>;
  if (!pick) return sheet(
    <div className="hsearch">
      <div className="hs-top"><h2>היסטוריית תלמיד</h2>{X}</div>
      <label className="hs-box">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input ref={inp} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="שם התלמיד…" aria-label="חיפוש תלמיד" autoComplete="off" />
      </label>
      {nq ? (
        <ul className="hs-list">
          {found.length ? found.map((p) => <li key={p.id}><button onClick={() => choose(p)}>{p.name}</button></li>)
            : <li className="empty-li">לא נמצא תלמיד בשם הזה</li>}
        </ul>
      ) : <p className="hs-tip">מקלידים כמה אותיות מהשם, ובוחרים מהרשימה</p>}
    </div>
  );

  const list = (hist || []).slice(0, hwin === 'all' ? undefined : hwin);
  // סיכום: הסטטוסים הרגילים לפי הסדר, ואחריהם כל סטטוס אחר שהופיע (מילואים / אשפוז / חתונה…)
  const sts = [...ORDER, ...[...new Set(list.map((h) => h.status))].filter((st) => !ORDER.includes(st))];
  const counts = sts.map((st) => ({ st, n: list.filter((h) => h.status === st).length })).filter((c) => c.n);
  return sheet(
    <div className="hview">
      <div className="rtitle ct-x">
        {X}
        <button className="tsel hs-name" onClick={() => setPick(null)} title="תלמיד אחר">
          <span className="tsel-v">{pick.name}</span>
          <svg className="tsel-c" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m19 19-3-3" /></svg>
        </button>
        <TBtn label="כמה ביקורות אחורה" text={hwin === 'all' ? 'כל הביקורות שלו' : winText(hwin)} onClick={() => setHedit(true)} />
        {hedit && <IntroPick title={pick.name} only="win" zmanLabel="כל הביקורות שלו" views={[]} view="" win={hwin === 'all' ? 'zman' : hwin} needsWin={() => false}
          onDone={(_, w) => { setHedit(false); pickHwin(w === 'zman' ? 'all' : w); }} />}
        {hist && <span className="rtitle-n hs-sum">
          {counts.map((c) => <span key={c.st} className={'st-tag ct-' + (stCls[c.st] || 'x')}>{c.st} {c.n}</span>)}
        </span>}
      </div>
      {err ? <p className="empty">{err}</p> : !hist ? <p className="loading">טוען…</p> : (
        <ul className="tpanel rcard-list" key={pick.id + hwin}>
          {list.length ? list.map((h) => (
            <li key={h.id} className={h.note ? 'has-note' : undefined}>
              <span className="nm">#{h.number} · {h.date_heb} <small className="rosh-sub">{typeLabel(h.type)}</small></span>
              <span className={'st-tag ct-' + (stCls[h.status] || 'x')}>{h.status}</span>
              {h.note && <span className="nt">{h.note}</span>}
            </li>
          )) : <li className="empty-li">אין ביקורות לתלמיד הזה</li>}
        </ul>
      )}
    </div>
  );
}

/* ---------- כרטיס תלמיד: כל ההיסטוריה שלו ---------- */

type Hist = { id: number; number: number; date_heb: string; time: string; type: string; status: string; note?: string }[];


let sheets = 0;
/* "חזור" (בטלפון / בדפדפן) סוגר את החלון העליון בלבד ולא יוצא מהאפליקציה:
   כל חלון שנפתח מוסיף רשומה להיסטוריה; "חזור" סוגר את העליון; סגירה בכפתור מורידה את הרשומה שלו בשקט */
type SheetEntry = { close: () => void; level: number; seq: number; popped: boolean };
const sheetStack: SheetEntry[] = [];
let sheetSeq = 0, skipPops = 0, popBound = false;
function bindPop() {
  if (popBound || typeof window === 'undefined') return;
  popBound = true;
  window.addEventListener('popstate', () => {
    if (skipPops > 0) { skipPops--; return; }
    if (!sheetStack.length) return;
    const top = sheetStack.reduce((a, b) => (b.level > a.level || (b.level === a.level && b.seq > a.seq) ? b : a));
    top.popped = true;
    top.close();
  });
}
/** התנהגות משותפת לחלונות: Escape ו"חזור" סוגרים, והדף מאחור לא נגלל. level=1 לחלונית שנפתחת מעל חלון אחר */
function useSheet(onClose: () => void, level = 0, on = true, lock = true) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!on) return;
    bindPop();
    const e: SheetEntry = { close: () => ref.current(), level, seq: ++sheetSeq, popped: false };
    sheetStack.push(e);
    try { history.pushState({ ...(history.state || {}), sheet: sheetStack.length }, ''); } catch {}
    const esc = (k: KeyboardEvent) => { if (k.key === 'Escape') ref.current(); };
    if (lock) {
      document.addEventListener('keydown', esc);
      // כמה חלונות זה על זה (היסטוריה + חלונית הבחירה): הדף מאחור משתחרר רק כשהאחרון נסגר
      sheets++; document.body.style.overflow = 'hidden';
    }
    return () => {
      if (lock) {
        document.removeEventListener('keydown', esc);
        if (--sheets <= 0) { sheets = 0; document.body.style.overflow = ''; }
      }
      const i = sheetStack.indexOf(e); if (i >= 0) sheetStack.splice(i, 1);
      if (!e.popped) { skipPops++; try { history.back(); } catch { skipPops--; } }
    };
  }, [level, on, lock]);
}

/* ---------- חלון קטן: ההערה המלאה של משבצת ---------- */

function NoteCard({ card, review, onClose, onStudent }: {
  card: { name: string; status: string; note: string }; review: Review; onClose: () => void; onStudent: () => void;
}) {
  useSheet(onClose);
  return (
    <div className="rcard-bg center" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="rnote" role="dialog" aria-modal="true" aria-label={`הערה — ${card.name}`}>
        <header className="rcard-h">
          <div>
            <h2>{card.name}</h2>
            <p className="rosh-sub">ביקורת #{review.number} · {review.date_heb} · {review.time} · {card.status}</p>
          </div>
          <button className="rcard-x" onClick={onClose} aria-label="סגירה">✕</button>
        </header>
        <p className="rnote-text">{card.note}</p>
        <div className="rnote-actions"><button className="btn" onClick={onStudent}>להיסטוריה של התלמיד</button></div>
      </section>
    </div>
  );
}

/* ---------- בקשות לבצע ביקורת ---------- */

type Req = {
  id: number; at: string; asked_at: string; note: string; reply: string;
  status: 'pending' | 'counter' | 'approved'; label: string; asked_label: string; ymd: string; hhmm: string;
};

function useRoshRequests(token: string) {
  const [list, setList] = useState<Req[]>([]);
  const [msg, setMsg] = useState('');
  const reload = useCallback(async () => {
    try {
      const r = await fetch(`/api/rosh/${token}/requests`, { cache: 'no-store' });
      if (r.ok) setList((await r.json()).requests);
    } catch {}
  }, [token]);
  useEffect(() => {
    reload();
    const t = setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    const onVis = () => { if (!document.hidden) reload(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, [reload]);
  const act = useCallback(async (b: Record<string, unknown>) => {
    const r = await fetch(`/api/rosh/${token}/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'שגיאה');
    await reload();
  }, [token, reload]);
  const flash = useCallback((m: string) => { setMsg(m); setTimeout(() => setMsg(''), 5000); }, []);
  return { list, reload, act, msg, flash };
}


function RequestsStrip({ reqs, onPick }: { reqs: ReturnType<typeof useRoshRequests>; onPick: (r: Req) => void }) {
  const [busy, setBusy] = useState(0);
  const run = async (id: number, b: Record<string, unknown>, done: string) => {
    if (busy) return;
    setBusy(id);
    try { await reqs.act(b); reqs.flash(done); } catch (e) { reqs.flash(e instanceof Error ? e.message : String(e)); } finally { setBusy(0); }
  };
  const cancel = (r: Req) => { if (confirm(`לבטל את הבקשה לביקורת ב${r.label}?`)) run(r.id, { action: 'cancel', id: r.id }, 'הבקשה בוטלה'); };
  if (!reqs.list.length && !reqs.msg) return null;
  return (
    <div className="rreqs">
      {reqs.list.map((r) => (
        <div key={r.id} className={'rreq ' + r.status} aria-busy={busy === r.id}>
          {r.status === 'counter' ? (
            <>
              <p><b>המזכירות מציעה מועד אחר:</b> {r.label} <small>(במקום {r.asked_label})</small></p>
              {r.reply && <p className="rreq-reply">{r.reply}</p>}
              <div className="rreq-a">
                <button className="ok" disabled={!!busy} onClick={() => run(r.id, { action: 'accept', id: r.id }, 'אישרת — המזכירות קיבלה הודעה')}>✓ מאשר</button>
                <button disabled={!!busy} onClick={() => onPick(r)}>מועד אחר</button>
                <button disabled={!!busy} onClick={() => cancel(r)}>ביטול הבקשה</button>
              </div>
            </>
          ) : (
            <>
              <p>{r.status === 'approved' ? <b className="pass">✓ ביקורת מאושרת:</b> : <b>ביקשת ביקורת:</b>} {r.label}
                {r.status === 'pending' && <small> · ממתין לאישור המזכירות</small>}</p>
              {r.note && <p className="rreq-reply">{r.note}</p>}
              <div className="rreq-a">
                <button disabled={!!busy} onClick={() => onPick(r)}>שינוי מועד</button>
                <button disabled={!!busy} onClick={() => cancel(r)}>ביטול</button>
              </div>
            </>
          )}
        </div>
      ))}
      {reqs.msg && <p className="rreq-msg" role="status">{reqs.msg}</p>}
    </div>
  );
}

/* ---------- הדפסה — אותם דוחות כמו בהדפסה של המזכירות ---------- */

function PrintIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>;
}

function PrintCard({ token, initial, onClose }: { token: string; initial: PrintCount; onClose: () => void }) {
  const [kinds, setKinds] = useState<string[]>(REPORTS.map((r) => r.kind));
  const allOn = kinds.length === REPORTS.length;
  const toggleKind = (k: string) => setKinds((cur) => REPORTS.map((r) => r.kind).filter((x) => (x === k ? !cur.includes(x) : cur.includes(x))));
  const [count, setCount] = useState<PrintCount>(initial === 'zman' ? 'zman' : Math.min(Math.max(initial, 1), 10));
  const [data, setData] = useState<PrintData | null>(null);
  const [err, setErr] = useState('');
  useSheet(onClose);

  useEffect(() => {
    setData(null); setErr('');
    fetch(`/api/rosh/${token}?n=${count}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'שגיאה'); setData(j); })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [token, count]);

  const landscape = isLandscape(count, data);
  const ready = !!data?.reviews.length && kinds.length > 0;
  const many = count === 'zman' && (data?.reviews.length || 0) > 10;

  return (
    <>
      <div className="rcard-bg center" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <section className="rnote rprint" role="dialog" aria-modal="true" aria-label="הדפסה">
          <header className="rcard-h">
            <div>
              <h2>הדפסה</h2>
              <p className="rosh-sub">כמו ההדפסה של המזכירות{landscape ? ' · יודפס לרוחב הדף' : ''}</p>
            </div>
            <button className="rcard-x" onClick={onClose} aria-label="סגירה">✕</button>
          </header>
          <div className="rprint-b">
            <fieldset className="kinds">
              <legend>דוחות להדפסה</legend>
              <label className="chk chk-all"><input type="checkbox" checked={allOn} onChange={() => setKinds(allOn ? [] : REPORTS.map((r) => r.kind))} /> הכל</label>
              {REPORTS.map((r) => (
                <label key={r.kind} className="chk"><input type="checkbox" checked={kinds.includes(r.kind)} onChange={() => toggleKind(r.kind)} /> {r.label}</label>
              ))}
            </fieldset>
            <label className="rprint-n">מספר ביקורות
              <select value={String(count)} onChange={(e) => setCount(parseCount(e.target.value))}>{COUNT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            </label>
            {count === 'zman' && data && data.reviews.length > 0 && (
              <p className="rosh-sub">{data.zman || 'הזמן'}: {data.reviews.length} ביקורות{many ? ' — הטבלה תודפס בכמה חלקים של עד 10 ביקורות' : ''}</p>
            )}
            {err && <p className="when-err">{err}</p>}
            {data && !data.reviews.length && <p className="when-err">{count === 'zman' ? 'עוד לא נערכו ביקורות בזמן הזה.' : 'אין ביקורות סגורות.'}</p>}
          </div>
          <div className="rnote-actions">
            <button className="btn solid" onClick={() => window.print()} disabled={!ready}>{data ? 'הדפס' : 'טוען…'}</button>
            <button className="btn ghost" onClick={onClose}>ביטול</button>
          </div>
        </section>
      </div>
      {/* הדוחות עצמם — מוסתרים במסך ומופיעים רק בהדפסה */}
      {landscape && <style>{'@media print { @page { size: A4 landscape; } }'}</style>}
      <div id="printArea" className="rosh-print">
        {ready && REPORTS.filter((r) => kinds.includes(r.kind)).map((r) => <PrintReport key={r.kind} kind={r.kind} data={data!} landscape={landscape} />)}
      </div>
    </>
  );
}

/* ---------- ספירה: כמה פעמים בסטטוס ב-N הביקורות האחרונות ---------- */

// מילואים / אשפוז / חתונה — ניטרליים: לא נספרים. גם ביקורת שהתלמיד לא היה בה ברשימה לא נספרת.
const NEUTRAL = new Set(['מילואים', 'אשפוז', 'חתונה']);
const stOf = (s: string) => s || 'נוכח'; // תא ריק = נוכח
const dotCls: Record<string, string> = { 'נוכח': 'p', 'בישוב': 'b', 'חסר': 'c', 'לא ענה': 'l', 'נרשם': 'n' };

/** ב-n הביקורות האחרונות: כמה פעמים בסטטוס (hits), מתוך כמה שנספרו (seen), ורצף נוכחי מהאחרונה (run) */
function countOf(statuses: string[], out: boolean[] | undefined, st: string, n: number) {
  let run = 0, hits = 0, seen = 0, broken = false;
  for (let i = 0; i < Math.min(n, statuses.length); i++) {   // מהחדשה לישנה
    if (out?.[i]) continue;
    const s = stOf(statuses[i]);
    if (NEUTRAL.has(s)) continue;
    seen++;
    if (isSt(s, st)) { hits++; if (!broken) run++; } else broken = true;
  }
  return { run, hits, seen };
}

