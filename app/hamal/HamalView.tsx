'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlphaIndex, AttendanceTrack } from '../ui/track';

type Call = { by: string; byId: string; state: string; note: string; busy: boolean; ago: number };
type Row = { id: string; name: string; phone: string; note: string; call: Call | null };
type Data = { in: false; test?: boolean } | { in: true; test?: boolean; me: { id: string; name: string }; review: { id: number; time: string; date: string }; stats: { total: number; present: number }; list: Row[] };

const STATES: [string, string][] = [['coming', 'בדרך / תכף מגיע'], ['noanswer', 'לא ענה לטלפון'], ['bishuv', 'בישוב, לא מגיע'], ['away', 'מחוץ לישוב']];
const LABEL: Record<string, string> = { calling: 'מתקשר אליו עכשיו', coming: 'בדרך / תכף מגיע', noanswer: 'לא ענה לטלפון', bishuv: 'בישוב, לא מגיע', away: 'מחוץ לישוב', other: '' };
const PENDING = 'bk_hamal_call';

const letterOf = (name: string) => name.trim().charAt(0);
const handled = (r: Row) => !!r.call && (r.call.busy || ['coming', 'bishuv', 'away', 'other'].includes(r.call.state));
const ago = (s: number) => (s < 60 ? 'עכשיו' : s < 3600 ? `לפני ${Math.round(s / 60)} דק׳` : `לפני ${Math.round(s / 3600)} שע׳`);

async function post(body: object) {
  const r = await fetch('/api/hamal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'שגיאה'), { out: !!j.out });
  return j;
}

export default function HamalView() {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [report, setReport] = useState<Row | null>(null);   // חלון "מה הוא אמר?"
  const [flash, setFlash] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/hamal', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'שגיאה');
      setData(j); setErr('');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 4000);
    return () => clearInterval(t);
  }, [load]);

  // חוזרים מהשיחה: קופץ "דיברת עכשיו עם… מה הוא אמר?"
  const listRef = useRef<Row[]>([]);
  if (data?.in) listRef.current = data.list;
  useEffect(() => {
    const back = () => {
      if (document.hidden) return;
      let p: { id: string; name: string; at: number } | null = null;
      try { p = JSON.parse(sessionStorage.getItem(PENDING) || 'null'); } catch {}
      if (!p || Date.now() - p.at < 1500) return;
      sessionStorage.removeItem(PENDING);
      if (Date.now() - p.at > 30 * 60_000) return;
      const row = listRef.current.find((r) => r.id === p!.id) || { id: p.id, name: p.name, phone: '', note: '', call: null };
      setReport(row);
      load();
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    window.addEventListener('pageshow', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); window.removeEventListener('pageshow', back); };
  }, [load]);

  const say = (m: string) => { setFlash(m); setTimeout(() => setFlash(''), 2600); };

  // הפס הנעוץ למעלה (אחוזים) — גובהו נכנס ל---hdr, כדי שפס האותיות ידלג לקטע הנכון
  const stickRef = useRef<HTMLDivElement>(null);
  const isIn = !!data?.in;
  useEffect(() => {
    const el = stickRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--hdr', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isIn]);

  if (!data) return <div className="hamal"><p className="loading">{err || 'טוען…'}</p></div>;
  if (!data.in && data.test) return <AdminLogin onIn={load} />;
  if (!data.in) return <Login onIn={load} />;

  const me = data.me;
  const call = async (r: Row) => {
    if (r.call?.busy && r.call.byId !== me.id && !confirm(`${r.call.by} מתקשר אליו עכשיו. להתקשר בכל זאת?`)) return;
    try { await post({ action: 'claim', id: r.id }); } catch (e) { if ((e as { out?: boolean }).out) return load(); }
    try { sessionStorage.setItem(PENDING, JSON.stringify({ id: r.id, name: r.name, at: Date.now() })); } catch {}
    window.location.href = `tel:${r.phone}`;
  };
  const coming = data.list.filter((r) => r.call?.state === 'coming').length;
  const { total, present } = data.stats;
  const passed = total > 0 && present / total >= 0.85;
  // לפי א-ב, בקבוצות לפי האות (כמו בביקורת) — עם פס אותיות בצד
  const sorted = [...data.list].sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const groups: [string, Row[]][] = [];
  for (const r of sorted) {
    const l = letterOf(r.name);
    if (!groups.length || groups[groups.length - 1][0] !== l) groups.push([l, []]);
    groups[groups.length - 1][1].push(r);
  }
  const left = new Map<string, number>();
  for (const r of data.list) left.set(letterOf(r.name), (left.get(letterOf(r.name)) || 0) + (handled(r) ? 0 : 1));

  return (
    <div className="hamal">
      {/* כותרת + אחוזים — פס אחד שנעוץ למעלה מההתחלה, ופס האותיות מתחיל תמיד מתחתיו */}
      <header className="hamal-top hamal-stick" ref={stickRef}>
        <h1>חמ״ל ביקורת אמת</h1>
        <p className="hamal-sub">{data.review.date} · {data.review.time} · שלום {me.name}</p>
        <div className="hamal-count">
          <b>{data.list.length}</b><span>עוד לא הגיעו</span>
          {coming > 0 && <em>{coming} בדרך</em>}
        </div>
        <AttendanceTrack reviewId={data.review.id} present={present} total={total} loaded />
        {passed && <p className="hamal-pass">🎉 עברנו את ה-85%! ממשיכים עד האחרון</p>}
      </header>
      <div className={'hamal-intro' + (groups.length >= 4 ? ' has-alpha' : '')}>
        {data.test && <p className="hamal-test">מצב בדיקה — כניסה למנהלים בלבד</p>}
        <p className="hamal-how">לוחצים על הטלפון ומתקשרים. כולם רואים שאתה מטפל בו — ואחרי השיחה מעדכנים מה הוא אמר.</p>
      </div>
      {err && <p className="hamal-err">{err}</p>}
      {!data.list.length ? <p className="hamal-done">✓ כולם נמצאו. תודה!</p> : (
        <div className={'hamal-groups' + (groups.length >= 4 ? ' has-alpha' : '')}>
          <AlphaIndex letters={groups.map((g) => g[0])} left={left} />
          {groups.map(([letter, items]) => (
            <section key={letter} data-letter={letter} aria-label={`אות ${letter}`}>
              <h3 className="hletter">{letter}</h3>
              <ul className="hamal-list">
                {items.map((r) => {
                  const c = r.call;
                  const mine = c?.byId === me.id;
                  const line = !c ? '' : c.busy ? `${mine ? 'אתה' : c.by} מתקשר אליו עכשיו`
                    : c.state === 'calling' ? `${mine ? 'התקשרת' : `${c.by} התקשר`} ${ago(c.ago)}`
                    : `${LABEL[c.state] || ''}${c.note ? `${LABEL[c.state] ? ' — ' : ''}${c.note}` : ''} · ${mine ? 'עדכנת' : c.by} ${ago(c.ago)}`;
                  return (
                    <li key={r.id} className={'hrow' + (c ? ' s-' + (c.busy ? 'busy' : c.state) : '')}>
                      <div className="hname">
                        <b>{r.name}</b>
                        {r.note && <small className="hnote">{r.note}</small>}
                        {line && <small className="hcall">{line}</small>}
                      </div>
                      <button className="hupd" onClick={() => setReport(r)} aria-label={`עדכון על ${r.name}`}>עדכון</button>
                      {r.phone
                        ? <button className="hphone" onClick={() => call(r)} aria-label={`התקשרות ל${r.name}`}><PhoneIcon /></button>
                        : <span className="hnophone">אין מספר</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      <button className="hamal-out" onClick={async () => { await post({ action: 'logout' }).catch(() => {}); load(); }}>יציאה</button>
      {report && <Report row={report} onClose={async (saved) => {
        if (!saved) await post({ action: 'release', id: report.id }).catch(() => {});
        setReport(null); if (saved) say('עודכן — כולם רואים'); load();
      }} />}
      {flash && <div className="hamal-flash" role="status">{flash}</div>}
    </div>
  );
}

function Report({ row, onClose }: { row: Row; onClose: (saved: boolean) => void }) {
  const [state, setState] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try { await post({ action: 'report', id: row.id, state: state || 'other', note }); onClose(true); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <div className="hsheet-bg" onClick={(e) => { if (e.target === e.currentTarget) onClose(false); }}>
      <section className="hsheet" role="dialog" aria-modal="true" aria-label="מה הוא אמר">
        <h2>דיברת עכשיו עם {row.name}?</h2>
        <p className="hamal-sub">מה הוא אמר? כולם יראו את זה — ולא יתקשרו אליו שוב סתם.</p>
        <div className="hstates">
          {STATES.map(([k, l]) => (
            <button key={k} className={'hstate s-' + k} aria-pressed={state === k} onClick={() => setState(state === k ? '' : k)}>{l}</button>
          ))}
        </div>
        <input className="hnote-in" value={note} maxLength={100} onChange={(e) => setNote(e.target.value)} placeholder="עוד משהו? (לא חובה)" enterKeyHint="done" />
        {err && <p className="hamal-err">{err}</p>}
        <div className="hsheet-a">
          <button className="btn solid" disabled={busy || (!state && !note.trim())} onClick={save}>שמירה</button>
          <button className="btn ghost" onClick={() => onClose(false)}>לא דיברתי איתו</button>
        </div>
      </section>
    </div>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await post({ action: 'login', id }); onIn(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); setBusy(false); }
  };
  return (
    <div className="login">
      <form className="card hamal-login" onSubmit={go}>
        <h1>חמ״ל ביקורת אמת</h1>
        <p className="sub">עוזרים לאתר את החברים שעוד לא הגיעו. הכניסה עם מספר הזהות שלך.</p>
        <input className="hnote-in" inputMode="numeric" autoComplete="off" value={id} onChange={(e) => setId(e.target.value)} placeholder="מספר זהות" aria-label="מספר זהות" autoFocus />
        {err && <p className="hamal-err">{err}</p>}
        <button className="btn solid" disabled={busy || id.replace(/\D/g, '').length < 5}>{busy ? 'בודק…' : 'כניסה'}</button>
      </form>
    </div>
  );
}

/** מצב בדיקה: כניסה עם הסיסמה של אפליקציית הביקורת */
function AdminLogin({ onIn }: { onIn: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await post({ action: 'admin', pw }); onIn(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); setBusy(false); }
  };
  return (
    <div className="login">
      <form className="card hamal-login" onSubmit={go}>
        <h1>חמ״ל ביקורת אמת</h1>
        <p className="hamal-test">מצב בדיקה — כניסה למנהלים בלבד</p>
        <p className="sub">הסיסמה של אפליקציית הביקורת</p>
        <input className="hnote-in" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="סיסמה" aria-label="סיסמה" autoFocus />
        {err && <p className="hamal-err">{err}</p>}
        <button className="btn solid" disabled={busy || !pw}>{busy ? 'בודק…' : 'כניסה'}</button>
      </form>
    </div>
  );
}

function PhoneIcon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384" /></svg>;
}
