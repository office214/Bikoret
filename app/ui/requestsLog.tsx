'use client';
// יומן בקשות: כל בקשת שינוי לאפליקציה – שורה לכל בקשה, ואיפה היא עומדת; פירוט נפתח מתחת לשורה.
// קריאה בלבד (השורות מגיעות מ-requests-log.json, ש-Claude מעדכן עם כל שינוי). המלצה אפשר לאשר (עוברת מיד ל-Claude) או לדחות.
import { useEffect, useMemo, useState } from 'react';
import log from '@/requests-log.json';
import { api, errMsg } from './kit';

type Entry = { id?: string; at: string; status: string; text: string; more?: string };
type Answer = { yes: boolean; at: number; sent: boolean };
const STATUS: Record<string, { label: string; tone: string }> = {
  done: { label: 'בוצע', tone: 'green' },
  waiting: { label: 'ממתין לך', tone: 'yellow' },
  open: { label: 'בתור', tone: 'blue' },
  partial: { label: 'בוצע חלקית', tone: 'orange' },
  failed: { label: 'לא הצליח', tone: 'red' },
  dropped: { label: 'בוטל', tone: 'grey' },
  suggest: { label: 'המלצה', tone: 'purple' },
};
const OPEN = new Set(['waiting', 'open', 'partial', 'failed', 'suggest']);
const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳'];
const dayOf = (d: string) => { const t = new Date(d + 'T12:00:00'); return `${t.getDay() === 6 ? 'שבת' : 'יום ' + DAYS[t.getDay()]} · ${t.getDate()}.${t.getMonth() + 1}`; };

export function RequestsLog() {
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [only, setOnly] = useState<'all' | 'open'>('all');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { api<{ answers: Record<string, Answer> }>('/api/requests-log').then((j) => setAnswers(j.answers || {})).catch(() => {}); }, []);
  const rows = useMemo(() => (log as Entry[]).map((it, i) => ({ ...it, key: it.id || `${it.at}-${i}` }))
    .filter((it) => !(it.status === 'suggest' && it.id && answers[it.id] && !answers[it.id].yes))
    .sort((a, b) => b.at.localeCompare(a.at)), [answers]);
  const openCount = rows.filter((r) => OPEN.has(r.status)).length;
  const shown = only === 'open' ? rows.filter((r) => OPEN.has(r.status)) : rows;
  const days: { d: string; list: typeof rows }[] = [];
  for (const r of shown) { const d = r.at.slice(0, 10); if (days[days.length - 1]?.d !== d) days.push({ d, list: [] }); days[days.length - 1].list.push(r); }

  async function answer(it: Entry & { key: string }, yes: boolean) {
    setBusy(it.key + (yes ? 'y' : 'n')); setErr('');
    try {
      const j = await api<{ sent: boolean; error: string }>('/api/requests-log', { body: { id: it.id, yes } });
      setAnswers((a) => ({ ...a, [it.id!]: { yes, sent: j.sent, at: Date.now() } }));
      if (yes && !j.sent) setErr(`האישור נשמר, אבל לא נשלח לקלוד: ${j.error}`);
    } catch (e) { setErr(errMsg(e)); }
    setBusy('');
  }

  return (
    <div className="rlog">
      <div className="rlog-bar">
        <span className="sub" style={{ margin: 0 }}>{rows.length} בקשות · {openCount} פתוחות</span>
        <span className="rlog-filter" role="group" aria-label="סינון">
          <button type="button" className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>הכול</button>
          <button type="button" className={only === 'open' ? 'on' : ''} onClick={() => setOnly('open')}>פתוחות</button>
        </span>
      </div>
      {err && <p className="rlog-err" onClick={() => setErr('')}>{err}</p>}
      {!shown.length && <p className="sub">אין כאן כלום.</p>}
      {days.map(({ d, list }) => (
        <div key={d} className="rlog-day">
          <h3>{dayOf(d)}</h3>
          <ul>
            {list.map((it) => {
              const a = it.id ? answers[it.id] : undefined;
              const st = it.status === 'suggest' && a?.yes ? { label: a.sent ? 'אושר – בביצוע' : 'אושר', tone: 'blue' } : (STATUS[it.status] || STATUS.open);
              const more = !!it.more || it.status === 'suggest';
              const isOpen = openKey === it.key;
              return (
                <li key={it.key} className={'rlog-row' + (isOpen ? ' open' : '') + (it.status === 'suggest' ? ' sug' : '')}>
                  <button type="button" className="rlog-line" disabled={!more} aria-expanded={more ? isOpen : undefined} onClick={() => more && setOpenKey(isOpen ? null : it.key)}>
                    <span className="rlog-time">{it.at.slice(11, 16)}</span>
                    {it.status === 'suggest' && <span className="rlog-bulb" aria-hidden="true">💡</span>}
                    <span className="rlog-text">{it.text}</span>
                    <span className={'rlog-pill t-' + st.tone}>{st.label}</span>
                    <span className="rlog-chev" aria-hidden="true">{more && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>}</span>
                  </button>
                  {more && (
                    <div className="rlog-more" inert={!isOpen}>
                      <div className="rlog-more-in">
                        <div className="rlog-more-body">
                          {it.more && <p>{it.more}</p>}
                          {it.status === 'suggest' && (!a ? (
                            <div className="rlog-ask">
                              <button type="button" className="btn solid" disabled={!!busy} onClick={() => answer(it, true)}>{busy === it.key + 'y' ? 'שולח…' : 'אישור – לבצע'}</button>
                              <button type="button" className="btn ghost" disabled={!!busy} onClick={() => answer(it, false)}>לא</button>
                            </div>
                          ) : a.yes && !a.sent ? (
                            <div className="rlog-ask"><span className="sub" style={{ margin: 0 }}>אושר, עוד לא נשלח לקלוד.</span>
                              <button type="button" className="btn ghost" disabled={!!busy} onClick={() => answer(it, true)}>{busy === it.key + 'y' ? 'שולח…' : 'לשלוח עכשיו'}</button></div>
                          ) : <p className="sub">אושר ונשלח לביצוע.</p>)}
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
