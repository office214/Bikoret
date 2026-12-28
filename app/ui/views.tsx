'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, AsyncButton, errMsg, useDialogSub, NO_ANSWER, pctText, Result, STATUSES, TYPES, typeLabel, useUi, Warn } from './kit';
import type { ReviewState } from './App';
import { GroupWa, useSms, ScheduledChip, toNoAnswer } from './useSms';
import { SendDot } from './replies';
import { COUNT_OPTIONS, isLandscape, parseCount, PrintReport, REPORTS, type PrintCount, type PrintData } from './printReport';
import { PushToggle } from './push';
import { ADMIN_PUSH } from './requests';
import { RequestsLog } from './requestsLog';
import reqLog from '@/requests-log.json';

type HistRow = {
  id: number; number: number; session: string; type: string; date_heb: string; time: string; total: number; present: number;
  bishuv: number; chaser: number; lo_ana: number; nirsham: number; pct: number | null; passed: boolean | null; imported: boolean; test?: boolean;
};

/* ======================= תוצאות ======================= */

export function HistoryView({ admin }: { admin: boolean }) {
  const [rows, setRows] = useState<HistRow[] | null>(null);
  const [err, setErr] = useState('');
  const { dialog, toast } = useUi();

  useEffect(() => { api<HistRow[]>('/api/history').then(setRows).catch((e) => setErr(errMsg(e))); }, []);

  const open = async (r: HistRow) => {
    const data = await api<{ entries: { id: string; last_name: string; first_name: string; status: string; note?: string }[] }>(`/api/history/${r.id}`).catch((e) => ({ error: errMsg(e) }));
    const groups = new Map<string, string[]>();
    if ('entries' in data) data.entries.forEach((e) => {
      if (!groups.has(e.status)) groups.set(e.status, []);
      groups.get(e.status)!.push(`${e.last_name} ${e.first_name}` + (e.note ? ` (${e.note})` : ''));
    });
    const action = await dialog({
      title: `ביקורת #${r.number} — ${r.date_heb}${r.test ? ' (מצב בדיקה)' : ''}`, cancel: false, ok: 'סגור',
      body: (close) => 'error' in data ? <p>{data.error}</p> : (
        <>
          <p className="sub">{[r.time, r.type, pctText(r.pct)].filter(Boolean).join(' · ')} · <Result passed={r.passed} /></p>
          {!groups.size && <p>כל התלמידים היו נוכחים.</p>}
          {[...groups].map(([st, names]) => (
            <div key={st}>
              <h3 style={{ margin: '12px 0 4px', fontSize: '1em' }}><Warn show={st === NO_ANSWER} />{st} ({names.length})</h3>
              <p style={{ margin: 0 }}>{names.join(' · ')}</p>
            </div>
          ))}
          {admin && <button type="button" className="btn danger" style={{ marginTop: 16 }} onClick={() => close('delete')}>מחק ביקורת זו מהתוצאות</button>}
        </>
      ),
    });
    if (action !== 'delete') return;
    const ok = await dialog({
      title: `מחיקת ביקורת #${r.number}`, ok: 'מחק לצמיתות',
      body: <><p><Warn />הביקורת מ-{r.date_heb} ({r.total} תלמידים) ותוצאותיה יימחקו לצמיתות. אי אפשר לבטל.</p>
        <p className="sub">הביקורות שאחריה יקבלו מספר אחד פחות, כדי שהרצף יישמר (למשל #{r.number + 1} תהפוך ל-#{r.number}).</p></>,
    });
    if (!ok) return;
    try {
      const res = await api<{ renumbered: number }>(`/api/history/${r.id}`, { method: 'DELETE' });
      setRows(await api<HistRow[]>('/api/history')); // המספרים של הביקורות שאחריה השתנו
      toast(`ביקורת #${r.number} נמחקה` + (res.renumbered ? ` · ${res.renumbered} ביקורות מוספרו מחדש` : ''));
    } catch (e) { toast(errMsg(e)); }
  };

  return (
    <>
      <StudentHistory />
      <div className="card">
        <h2>כל הביקורות</h2>
        <p className="sub">לחיצה על שורה מציגה מי לא היה נוכח.</p>
        {err ? <div className="empty">{err}</div> : !rows ? <div className="loading">טוען…</div> : !rows.length ? <div className="empty">עדיין אין ביקורות סגורות.</div> : (
          <div className="twrap">
            <table>
              <thead><tr>
                <th className="num">#</th><th>תאריך</th><th>שעה</th><th>סוג</th><th className="num">תלמידים</th><th className="num">חסר</th>
                <th className="num">נרשם</th><th className="num">בישוב</th><th className="num">לא ענה</th><th className="num">נוכחות</th><th>תוצאה</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="click" tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r); } }}>
                    <td className="num">{r.number}{r.test && <span className="tbadge" title="נסגרה במצב בדיקה">בדיקה</span>}</td><td>{r.date_heb}</td><td>{r.time}</td><td>{typeLabel(r.type)}</td>
                    <td className="num">{r.total}</td><td className="num">{r.chaser}</td><td className="num">{r.nirsham}</td>
                    <td className="num">{r.bishuv}</td><td className="num">{r.lo_ana}</td>
                    <td className="num"><b>{pctText(r.pct)}</b></td><td><Result passed={r.passed} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function StudentHistory() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; last_name: string; first_name: string }[]>([]);
  const [sel, setSel] = useState<{ id: string; name: string } | null>(null);
  const [hist, setHist] = useState<{ id: number; number: number; date_heb: string; time: string; type: string; status: string; note?: string; imported: boolean }[] | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      api<typeof found>(`/api/students?q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal }).then(setFound).catch(() => {});
    }, 200);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  const pick = async (s: { id: string; last_name: string; first_name: string }) => {
    setSel({ id: s.id, name: `${s.last_name} ${s.first_name}` });
    setFound([]); setQ(''); setHist(null);
    setHist(await api(`/api/students/${s.id}`));
  };

  const counts = new Map<string, number>();
  hist?.forEach((h) => counts.set(h.status, (counts.get(h.status) || 0) + 1));

  return (
    <div className="card">
      <h2>היסטוריה של תלמיד</h2>
      <label className="sr-only" htmlFor="stuq">שם תלמיד</label>
      <input id="stuq" className="search" type="search" placeholder="הקלד לפחות 2 אותיות משם התלמיד" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" enterKeyHint="search"
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
      {found.length > 0 && (
        <ul className="list" style={{ marginTop: 8 }}>
          {found.map((s) => <li key={s.id}><button className="btn ghost" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => pick(s)}>{s.last_name} {s.first_name}</button></li>)}
        </ul>
      )}
      {sel && (
        <div style={{ marginTop: 12 }}>
          <p style={{ margin: '0 0 8px' }}><b>{sel.name}</b>{hist && ' — ' + [...counts].map(([k, v]) => `${k} ${v}`).join(' · ')}</p>
          {!hist ? <div className="loading">טוען…</div> : (
            <>
              <div className="twrap" style={{ maxHeight: 340, overflow: 'auto' }}>
                <table>
                  <thead><tr><th className="num">#</th><th>תאריך</th><th>שעה</th><th>סוג</th><th>סטטוס</th></tr></thead>
                  <tbody>{hist.map((h) => <tr key={h.id}><td className="num">{h.number}</td><td>{h.date_heb}</td><td>{h.time}</td><td>{typeLabel(h.type)}</td><td><Warn show={h.status === NO_ANSWER} />{h.status}{h.note ? <span className="sub"> — {h.note}</span> : null}</td></tr>)}</tbody>
                </table>
              </div>
              {hist.some((h) => h.imported) && <p className="sub" style={{ marginTop: 8 }}>בביקורות שיובאו מהגיליון הישן מופיעות רק היעדרויות.</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ======================= הדפסה ======================= */

export function PrintView() {
  // אילו דוחות להדפיס — בחירה מרובה; ברירת מחדל: כולם
  const [kinds, setKinds] = useState<string[]>(REPORTS.map((r) => r.kind));
  const allOn = kinds.length === REPORTS.length;
  const toggleKind = (k: string) => setKinds((cur) => REPORTS.map((r) => r.kind).filter((x) => (x === k ? !cur.includes(x) : cur.includes(x))));
  const [count, setCount] = useState<PrintCount>(3);
  const [data, setData] = useState<PrintData | null>(null);
  const [err, setErr] = useState('');

  // נתון אחד מהשרת (כל התלמידים), והסינונים נעשים כאן — מהיר יותר מ-5 קריאות
  useEffect(() => {
    setData(null); setErr('');
    api<PrintData>(`/api/print?kind=all&count=${count}`).then(setData).catch((e) => setErr(errMsg(e)));
  }, [count]);

  const landscape = isLandscape(count, data);
  const zmanInfo = count === 'zman' && data ? ` ${data.zman || 'הזמן'}: ${data.reviews.length} ביקורות${data.reviews.length > 10 ? ' — הטבלה תודפס בכמה חלקים של עד 10 ביקורות' : ''}.` : '';

  return (
    <>
      {landscape && <style>{'@media print { @page { size: A4 landscape; } }'}</style>}
      <div className="card no-print">
        <h2>הדפסה</h2>
        <p className="sub">תלמידי הביקורת הנוכחית, לפי הביקורות האחרונות שנסגרו.{zmanInfo}{landscape ? ' יודפס לרוחב הדף.' : ''}</p>
        <div className="grid">
          <fieldset className="f kinds">
            <legend>דוחות להדפסה</legend>
            <label className="chk chk-all"><input type="checkbox" checked={allOn} onChange={() => setKinds(allOn ? [] : REPORTS.map((r) => r.kind))} /> הכל</label>
            {REPORTS.map((r) => (
              <label key={r.kind} className="chk"><input type="checkbox" checked={kinds.includes(r.kind)} onChange={() => toggleKind(r.kind)} /> {r.label}</label>
            ))}
          </fieldset>
          <label className="f">מספר ביקורות
            <select value={String(count)} onChange={(e) => setCount(parseCount(e.target.value))}>{COUNT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          </label>
        </div>
        <div className="actions"><button className="btn solid" onClick={() => window.print()} disabled={!data?.reviews.length || !kinds.length}>הדפס</button></div>
      </div>
      <div id="printArea">
        {err ? <div className="empty">{err}</div> : !data ? <div className="loading">טוען…</div> : !data.reviews.length ? <div className="empty">{count === 'zman' ? 'עוד לא נערכו ביקורות בזמן הזה.' : 'אין ביקורות סגורות.'}</div> : (
          REPORTS.filter((r) => kinds.includes(r.kind)).map((r) => <PrintReport key={r.kind} kind={r.kind} data={data} landscape={landscape} />)
        )}
      </div>
    </>
  );
}

/* ======================= ניהול ======================= */

type AdminStatus = {
  google: boolean; sheetsEmail: string;
  reviews: { imported: number; closed: number; last_number: number | null; gaps: number[] };
  passwords: { user: boolean; admin: boolean };
  sms: { token: string; username: string; source: string; adminPhone: string; ready: boolean; fromEnv: Record<string, boolean>; testPhone: string };
};

/** זרימת סגירת הביקורת (סיכום ← אישור ← שמירה ← התראה ← עדכון בוואטסאפ). משותפת לניהול ולכפתור בתחתית הרשימה */
export async function closeReview({ rv, meta, counts, dialog, toast, onDone }: {
  rv: ReviewState; meta: { date_heb: string; time: string; type: string }; counts: Record<string, number>;
  dialog: ReturnType<typeof useUi>['dialog']; toast: ReturnType<typeof useUi>['toast']; onDone: () => void;
}) {
  const r = rv.review;
  if (!r) return;
  const pct = counts.all ? Math.round(((counts['נוכח'] + counts['בישוב']) / counts.all) * 1000) / 10 : 0;
  const ok = await dialog({
    title: 'סגירת ביקורת', ok: 'סגור ושמור',
    body: (
      <>
        <p>{[meta.date_heb, meta.time, meta.type].join(' · ')}</p>
        <div className="twrap"><table><tbody>
          {STATUSES.map((s) => <tr key={s}><td><Warn show={s === NO_ANSWER} />{s}</td><td className="num">{counts[s]}</td></tr>)}
          {counts['מילואים'] > 0 && <tr><td className="sub">מתוכם במילואים (נחשבים נוכחים)</td><td className="num">{counts['מילואים']}</td></tr>}
          {counts['אשפוז'] > 0 && <tr><td className="sub">מתוכם באשפוז (נחשבים נוכחים)</td><td className="num">{counts['אשפוז']}</td></tr>}
          {counts['חתונה'] > 0 && <tr><td className="sub">מתוכם בחתונה / שבע ברכות (נחשבים נוכחים)</td><td className="num">{counts['חתונה']}</td></tr>}
          <tr><th>אחוז נוכחות</th><th className="num">{pct}%</th></tr>
        </tbody></table></div>
        {counts[NO_ANSWER] > 0 && <p className="warn-ic">⚠ {counts[NO_ANSWER]} תלמידים עדיין &quot;לא ענה&quot;.</p>}
      </>
    ),
  });
  if (!ok) return;
  try {
    await rv.waitSaved();
    const res = await api<{ number: number; pct: string; passed: boolean; test?: boolean }>(`/api/review/${r.id}/close`, { body: meta });
    toast(`ביקורת #${res.number} נשמרה — ${pctText(Number(res.pct))} · ${res.passed ? 'עובר' : 'נכשל'}${res.test ? ' · סומנה כבדיקה' : ''}`);
    // התראה לראש הישיבה — רק באישור (ביקורות ניסיון לא שולחים)
    type Wa = { text: string; recipients: { name: string; phone: string }[]; direct?: boolean; test?: string | null };
    const info = await api<{ devices: number; wa: Wa | null }>(`/api/review/${r.id}/notify`).catch(() => ({ devices: 0, wa: null }));
    let update = true; // כשאין מחשב רשום — שואלים ישר על וואטסאפ (שם אפשר לענות "לא")
    // מצב בדיקה: לא שולחים התראה למחשב של ראש הישיבה (וגם לא שואלים)
    if (info.wa?.test) toast('מצב בדיקה — לא נשלחה התראה למחשב של ראש הישיבה');
    else if (info.devices > 0) {
      update = !!(await dialog({
        title: 'לשלוח התראה לראש הישיבה?', ok: 'שלח התראה', cancel: 'לא, זו ביקורת ניסיון',
        body: <p>תקפוץ אצלו התראה במחשב: <b>ביקורת #{res.number} נסגרה — {pctText(Number(res.pct))} · {res.passed ? 'עובר' : 'נכשל'}</b>. היא נשארת על המסך עד שהוא סוגר אותה.</p>,
      }));
      if (update) {
        try {
          const n = await api<{ sent: number; failed: number }>(`/api/review/${r.id}/notify`, { body: {} });
          toast(n.sent ? 'ההתראה נשלחה לראש הישיבה' : 'ההתראה לא נשלחה — ייתכן שההרשמה במחשב שלו פגה');
        } catch (e) { toast(errMsg(e)); }
      }
    }
    // ואחר כך — עדכון בוואטסאפ: לכל נמען כפתור שפותח את הצ'אט שלו עם ההודעה מוכנה
    if (update && info.wa && info.wa.recipients.length) {
      const wa = info.wa;
      const names = wa.recipients.map((x) => x.name).filter(Boolean).join(' ו');
      const choice = await dialog({ title: 'לעדכן גם בוואטסאפ?', ok: false, cancel: 'לא', body: (close) => <UpdateChoice names={names} direct={!!wa.direct} close={close} /> }) as 'now' | { at: string } | undefined | false;
      if (choice === 'now') await dialog({ title: 'עדכון בוואטסאפ', ok: 'סיום', cancel: false, body: wa.direct ? <WaDirectSend reviewId={r.id} wa={wa} /> : <WaSend wa={wa} /> });
      else if (choice && typeof choice === 'object') {
        try {
          const sc = await api<{ at: string; names: string[] }>(`/api/review/${r.id}/wa-schedule`, { body: { at: choice.at } });
          toast(`העדכון בוואטסאפ מתוזמן ל-${new Date(sc.at).toLocaleString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' })} — ${sc.names.join(' ו')}, בהפרש של כמה דקות`);
        } catch (e) { toast(errMsg(e)); }
      }
    }
    await rv.reload();
    onDone();
  } catch (e) { toast(errMsg(e)); }
}

export function AdminView({ user, rv, counts, goReview }: { user: { admin: boolean }; rv: ReviewState; counts: Record<string, number>; goReview: () => void }) {
  const { toast, dialog } = useUi();
  const sms = useSms(rv);
  const [st, setSt] = useState<AdminStatus | null>(null);
  const r = rv.review;
  const [meta, setMeta] = useState({ date_heb: r?.date_heb || '', time: r?.time || '', type: r?.type || 'פנימית' });
  useEffect(() => { setMeta({ date_heb: r?.date_heb || '', time: r?.time || '', type: r?.type || 'פנימית' }); }, [r?.id, r?.date_heb, r?.time, r?.type]);

  const loadStatus = useCallback(() => { if (user.admin) api<AdminStatus>('/api/admin/status').then(setSt).catch(() => {}); }, [user.admin]);
  useEffect(() => { loadStatus(); }, [loadStatus]);

  /**
   * שומר את הפרטים. אם השעה/הסוג משנים את רשימת התלמידים — שואל אם לסנכרן.
   * מחזיר false אם המשתמש ביטל.
   */
  const persistMeta = async (quiet = false): Promise<boolean> => {
    type Diff = { from: { session: string; type: string }; to: { session: string; type: string }; kept: number; added: string[]; removed: string[]; removedMarked: string[] };
    try {
      const res = await api<{ ok?: true; needsResync?: true; diff?: Diff }>(`/api/review/${r!.id}`, { method: 'PATCH', body: meta });
      if (res.needsResync && res.diff) {
        const d = res.diff;
        const what = [
          d.from.session !== d.to.session && `מ${d.from.session} ל${d.to.session}`,
          d.from.type !== d.to.type && `מ${typeLabel(d.from.type)} ל${typeLabel(d.to.type)}`,
        ].filter(Boolean).join(' ו');
        const names = (list: string[]) => list.length > 0 && (
          <details><summary>הצג שמות</summary><p className="sub" style={{ margin: '4px 0 0' }}>{list.join(' · ')}</p></details>
        );
        const choice = await dialog({
          title: 'לסנכרן את רשימת התלמידים?', ok: false, cancel: 'ביטול',
          body: (done) => (
            <>
              <p>הביקורת עוברת {what}, ולכן רשימת התלמידים שונה.</p>
              <ul className="resync">
                <li><b>{d.kept}</b> תלמידים נשארים — עם הסימון שכבר יש להם</li>
                <li><b>{d.added.length}</b> נוספים כ&quot;לא ענה&quot;{names(d.added)}</li>
                <li><b>{d.removed.length}</b> יוצאים מהביקורת{names(d.removed)}</li>
              </ul>
              {d.removedMarked.length > 0 && <p className="warn-ic">⚠ {d.removedMarked.length} מהיוצאים כבר סומנו, והסימון שלהם יימחק: {d.removedMarked.join(' · ')}</p>}
              <div className="actions">
                <button type="button" className="btn solid" onClick={() => done('apply')}>סנכרן תלמידים</button>
                <button type="button" className="btn" onClick={() => done('skip')}>שמור בלי לסנכרן</button>
              </div>
            </>
          ),
        });
        if (choice !== 'apply' && choice !== 'skip') return false;
        await rv.waitSaved();
        const r2 = await api<{ diff?: Diff }>(`/api/review/${r!.id}`, { method: 'PATCH', body: { ...meta, resync: choice } });
        await rv.reload();
        if (choice === 'apply' && r2.diff) toast(`סונכרן: ${r2.diff.added.length} נוספו, ${r2.diff.removed.length} יצאו`);
        else if (!quiet) toast('הפרטים נשמרו');
        return true;
      }
      await rv.reload();
      if (!quiet) toast('הפרטים נשמרו');
      return true;
    } catch (e) { toast(errMsg(e)); return false; }
  };
  const saveMeta = async () => { await persistMeta(); };

  const close = async () => {
    if (!r) return;
    // שעה/סוג ששונו ולא נשמרו — קודם שומרים (ושואלים על סנכרון אם צריך)
    if (meta.time !== r.time || meta.type !== r.type || meta.date_heb !== r.date_heb) {
      if (!(await persistMeta(true))) return;
    }
    await closeReview({ rv, meta, counts, dialog, toast, onDone: () => { loadStatus(); goReview(); } });
  };

  const discard = async () => {
    const ok = await dialog({ title: 'מחיקת הביקורת הפתוחה', body: <p>כל הסימונים בביקורת הזו יימחקו ולא יישמרו. להמשיך?</p>, ok: 'מחק' });
    if (!ok) return;
    try { await api(`/api/review/${r!.id}`, { method: 'DELETE' }); await rv.reload(); toast('הביקורת נמחקה'); } catch (e) { toast(errMsg(e)); }
  };

  // ניהול מחולק לנושאים: תפריט כפתורים, וכל נושא נפתח במסך משלו ("חזרה" / כפתור החזור בטלפון חוזרים לתפריט)
  const [section, setSection] = useState<AdminSection | null>(null);
  const openSection = (k: AdminSection) => { setSection(k); window.scrollTo(0, 0); try { if (history.state?.adm) history.replaceState({ ...history.state, adm: k }, ''); else history.pushState({ adm: k }, ''); } catch {} };
  const back = () => { if (history.state?.adm) history.back(); else setSection(null); };
  useEffect(() => {
    // יצאנו מהניהול בלשונית אחרת בזמן שמסך נושא היה פתוח: הרשומה שלו נשארה בהיסטוריה — מנקים אותה, אחרת "חזור" הבא לא היה סוגר כלום
    try { if (history.state?.adm) history.replaceState({ ...history.state, adm: undefined }, ''); } catch {}
    const onPop = () => setSection((history.state?.adm as AdminSection | undefined) ?? null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const reloadAll = () => { loadStatus(); rv.reload(); };

  const items: { key: AdminSection; title: string; sub: string; warn?: boolean; admin?: boolean; icon: keyof typeof AIC; tone: string }[] = [
    { key: 'review', icon: 'review', tone: 'blue', title: 'הביקורת הפתוחה', sub: r ? `${typeLabel(r.type)} · ${counts[NO_ANSWER]} לא ענו` : 'אין ביקורת פתוחה' },
    { key: 'sms', icon: 'sms', tone: 'purple', title: 'הודעות SMS', admin: true, sub: !st ? '…' : st.sms.testPhone ? `מצב בדיקה פעיל — רק ל-${st.sms.testPhone}` : st.sms.ready ? `מוגדר (${st.sms.username})` : 'עדיין לא מוגדר', warn: !!st && (!st.sms.ready || !!st.sms.testPhone) },
    { key: 'rosh', icon: 'rosh', tone: 'teal', title: 'מסך ראש הישיבה', admin: true, sub: 'קישור, וואטסאפ ובקשות' },
    { key: 'students', icon: 'db', tone: 'teal', title: 'הכנסה והוצאה מהביקורת', admin: true, sub: 'שינוי מצב לימודים במסד' },
    { key: 'db', icon: 'db', tone: 'orange', title: 'מסד התלמידים והיסטוריה', admin: true, sub: !st ? '…' : [st.sheetsEmail ? 'מחובר' : 'לא מחובר', st.reviews.gaps?.length ? `חסרים מספרים ברצף` : `רצף תקין עד #${st.reviews.last_number ?? '—'}`].join(' · '), warn: !!st && (!st.sheetsEmail || !!st.reviews.gaps?.length) },
    { key: 'log', icon: 'log', tone: 'gray', title: 'יומן בקשות לשינויים', admin: true, sub: (() => { const n = (reqLog as { status: string }[]).filter((x) => ['waiting', 'open', 'partial', 'failed', 'suggest'].includes(x.status)).length; return `${reqLog.length} בקשות${n ? ` · ${n} פתוחות` : ''}`; })() },
    { key: 'passwords', icon: 'lock', tone: 'red', title: 'סיסמאות', admin: true, sub: !st ? '…' : st.passwords.user && st.passwords.admin ? 'סיסמת כניסה וסיסמת מנהל מוגדרות' : 'חסרה סיסמה', warn: !!st && !(st.passwords.user && st.passwords.admin) },
  ];
  const cur = items.find((i) => i.key === section);

  if (cur) return (
    <>
      <div className="asec-head">
        <button type="button" className="back-arrow" onClick={back} aria-label="חזרה">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
        </button>
        <h2>{cur.title}</h2>
      </div>
      {section === 'review' && (r ? (
        <>
          {/* סיום הביקורת — למעלה, בכרטיס משלו */}
          <div className="card rv-end">
            <h2>סיום הביקורת</h2>
            <p className="sub">הסגירה שומרת את התוצאות ומקבלת מספר ביקורת.</p>
            <div className="rv-end-btns">
              <AsyncButton className="btn solid" busyText="סוגר…" onClick={close}>סגור ביקורת</AsyncButton>
              <button className="btn danger" onClick={discard}>מחק ביקורת</button>
            </div>
          </div>

          {/* פרטי הביקורת — שורה לכל שדה, הכותרת ליד השדה */}
          <ACard icon="review" tone="blue" title="פרטי הביקורת" status={`${meta.date_heb} · ${meta.time} · ${typeLabel(meta.type)}`}>
            <div className="frows">
              <label className="frow"><span>תאריך עברי</span><input value={meta.date_heb} onChange={(e) => setMeta({ ...meta, date_heb: e.target.value })} /></label>
              <label className="frow"><span>שעה</span><input type="time" value={meta.time} onChange={(e) => setMeta({ ...meta, time: e.target.value })} /></label>
              <label className="frow"><span>סוג</span><select value={meta.type} onChange={(e) => setMeta({ ...meta, type: e.target.value })}>{TYPES.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}</select></label>
            </div>
            <div className="actions"><AsyncButton className="btn ghost" onClick={saveMeta}>שמור פרטים</AsyncButton></div>
          </ACard>

          {/* SMS ידני — גיבוי בלבד, למטה. ביקורת אמת: אין "לא ענה" — יוצא לכל מי שמסומן "חסר" (כמו בשרת) */}
          <ACard icon="sms" tone="purple" title="שליחה ידנית" status="לגיבוי, אם משהו לא יצא">
            {r.type.startsWith('חיצונית')
              ? <p className="sub">נשלח לכל מי שמסומן &quot;חסר&quot; ({counts['חסר'] + counts[NO_ANSWER]}).</p>
              : <p className="sub">נשלח רק למי שמסומן &quot;לא ענה&quot; ({counts[NO_ANSWER]}){toNoAnswer(rv) < counts[NO_ANSWER] ? ` — "לא ענו" ייצא ל-${toNoAnswer(rv)}: מי ששלח תשובה שממתינה לאישור לא יקבל` : ''}.</p>}
            <div className="stack-btns">
              <AsyncButton className="btn sendb" busyText="שולח…" onClick={() => sms('start', counts[NO_ANSWER] + (r.type.startsWith('חיצונית') ? counts['חסר'] : 0))}><SendDot k="sms" />סמס התחלה</AsyncButton>
              <AsyncButton className="btn sendb" busyText="שולח…" onClick={() => sms('noanswer', toNoAnswer(rv))}><SendDot k="sms" />סמס לא ענו ({toNoAnswer(rv)})</AsyncButton>
              <ScheduledChip rv={rv} />
              <GroupWa reviewId={r.id} text={rv.groupText} />
            </div>
          </ACard>
        </>
      ) : <div className="card"><p className="sub" style={{ margin: 0 }}>אין ביקורת פתוחה. ביקורת חדשה נפתחת ממסך הבית (לשונית ביקורת).</p></div>)}
      {user.admin && st && section === 'sms' && <SmsSection st={st} reload={reloadAll} />}
      {user.admin && section === 'sms' && <InboundSms />}
      {user.admin && section === 'sms' && <><PendingWaUpdates /><AlertAdminCard /></>}
      {user.admin && section === 'sms' && <GeminiKey />}
      {user.admin && section === 'rosh' && <RoshLink />}
      {user.admin && section === 'rosh' && <WaRecipients />}
      {user.admin && section === 'rosh' && (
        <ACard icon="bell" tone="orange" title="בקשות מראש הישיבה" status="התראה לטלפון הזה כשמבקש ביקורת">
          <Info>במסך שלו יש כפתור &quot;בקשה לבצע ביקורת&quot; עם לוח עברי. הבקשה מגיעה כהתראה לטלפון הזה, ואחרי אישור — תזכורת שעה לפני המועד.</Info>
          <PushToggle {...ADMIN_PUSH} />
        </ACard>
      )}
      {user.admin && section === 'students' && <StudentsSection />}
      {user.admin && st && section === 'db' && <DbSection st={st} reload={reloadAll} />}
      {user.admin && st && section === 'passwords' && <div className="card"><Passwords st={st} reload={reloadAll} /></div>}
      {user.admin && section === 'log' && <div className="card"><p className="sub">כל מה שביקשת לשנות באפליקציה – שורה לכל בקשה, ואיפה היא עומדת. שורה עם חץ נפתחת לפירוט.</p><RequestsLog /></div>}
    </>
  );

  return (
    <>
      <nav className="amenu" aria-label="נושאי ניהול">
        {items.filter((i) => !i.admin || user.admin).map((i) => (
          <button key={i.key} className="amenu-item has-ic" onClick={() => openSection(i.key)}>
            <AIcon icon={i.icon} tone={i.tone} />
            <span className="t">{i.title}</span>
            <span className={'s' + (i.warn ? ' warn' : '')}>{i.warn ? '⚠ ' : ''}{i.sub}</span>
            {/* חץ מצויר (לא תו — בטקסט עברי הדפדפן הופך את התו "‹" לכיוון השני): פונה שמאלה, לאן שהכפתור מוביל */}
            <svg className="chev" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
        ))}
      </nav>
      <form className="amenu-logout" action="/api/auth/logout" method="post"><button className="btn logout">יציאה מהמערכת</button></form>
    </>
  );
}

type AdminSection = 'review' | 'sms' | 'rosh' | 'students' | 'db' | 'log' | 'passwords';

const Line = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <div className="okline"><span className={'dot ' + (ok ? 'on' : 'off')} aria-hidden="true" /><span>{ok ? '✓' : '⚠'} {children}</span></div>
);

/** מסד התלמידים, ייבוא ההיסטוריה ורצף המספרים */
function DbSection({ st, reload }: { st: AdminStatus; reload: () => void }) {
  const { toast, dialog } = useUi();
  const importHist = async () => {
    const ok = await dialog({ title: 'ייבוא היסטוריה', body: <p>ייבוא כל הביקורות מגליון &quot;מסד&quot; בקובץ &quot;ביקורת&quot;. ביקורות שכבר יובאו לא ייובאו שוב.</p>, ok: 'ייבא' });
    if (!ok) return;
    try {
      const r = await api<{ imported: number; skipped: number; entries: number }>('/api/admin/import', { body: {} });
      toast(`יובאו ${r.imported} ביקורות (${r.entries} רשומות)${r.skipped ? `, ${r.skipped} כבר היו קיימות` : ''}`);
      reload();
    } catch (e) { toast(errMsg(e)); }
  };
  return (
    <>
      <ACard icon="db" tone="orange" title="חיבור למסד" ok={!!st.sheetsEmail && !st.reviews.gaps?.length}
        status={[st.sheetsEmail ? 'מחובר' : 'לא מחובר', `${st.reviews.imported} ביקורות יובאו`, st.reviews.gaps?.length ? 'חסרים מספרים' : 'רצף תקין'].join(' · ')}>
      <Line ok={!!st.sheetsEmail}>{st.sheetsEmail ? `מסד התלמידים מחובר דרך ${st.sheetsEmail}` : 'מסד התלמידים עדיין לא מחובר'}</Line>
      <Line ok={st.reviews.imported > 0}>{st.reviews.imported ? `יובאו ${st.reviews.imported} ביקורות מהגיליון הישן` : 'ההיסטוריה עדיין לא יובאה'}</Line>
      <Line ok={!st.reviews.gaps?.length}>
        {!st.reviews.gaps?.length ? `רצף מספרי הביקורות תקין (עד #${st.reviews.last_number ?? '—'}) — נבדק ומסודר אוטומטית`
          : <>חסרים מספרים ברצף: {st.reviews.gaps.slice(0, 10).map((n) => `#${n}`).join(', ')} — יסודר אוטומטית בדקה הקרובה</>}
      </Line>
      <div className="actions">
        <a className="btn solid" href="/api/auth/login?connect=1">{st.sheetsEmail ? 'חיבור מחדש למסד' : 'חיבור למסד התלמידים'}</a>
        <AsyncButton className="btn" busyText="מייבא…" onClick={importHist} disabled={!st.sheetsEmail}>ייבוא היסטוריה</AsyncButton>
      </div>
      </ACard>
      <ACard icon="print" tone="purple" title="רשימת מוסדות 00 / 02 לתלייה" status="מי שייך לאיזה מוסד — להדפסה">
      <Info>כל התלמידים ולאיזה מוסד כל אחד שייך — כדי שידעו אם הודעת ביקורת אמת (00) או (02) קוראת להם. נבנית מחדש מהמסד המרכזי בכל פתיחה.</Info>
      <div className="actions">
        <a className="btn solid" href="/list?print=1" target="_blank" rel="noreferrer">הדפס רשימה</a>
        <a className="btn" href="/list" target="_blank" rel="noreferrer">צפייה</a>
      </div>
      </ACard>
    </>
  );
}

/** הגדרות SMS (019) ומצב בדיקה */
/* ---------- כרטיס הגדרה נפתח: אייקון צבעוני, כותרת, שורת מצב ---------- */
const AIC: Record<string, React.ReactNode> = {
  sms: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  test: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3" fill="currentColor" /></>,
  inbox: <><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></>,
  ai: <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2zM19 3v4M17 5h4" />,
  review: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="m9 14 2 2 4-4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  wa: <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z" />,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  db: <><ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" /></>,
  print: <><path d="M6 9V2h12v7" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
  log: <><path d="M8 6h13M8 12h13M8 18h13" /><path d="M3 6h.01M3 12h.01M3 18h.01" /></>,
  rosh: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
};
const AIcon = ({ icon, tone }: { icon: keyof typeof AIC; tone: string }) => (
  <span className={'aic ' + tone} aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{AIC[icon]}</svg></span>
);
function Info({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={'info-i' + (open ? ' on' : '')} aria-label="הסבר" aria-expanded={open} onClick={() => setOpen(!open)}>i</button>
      {open && <p className="sub info-txt">{children}</p>}
    </>
  );
}

function ACard({ icon, tone, title, status, ok, open, children }: { icon: keyof typeof AIC; tone: string; title: string; status?: React.ReactNode; ok?: boolean; open?: boolean; children: React.ReactNode }) {
  return (
    <details className="acard card" open={open}>
      <summary>
        <AIcon icon={icon} tone={tone} />
        <span className="acard-t"><b>{title}</b>{status && <small className={ok === undefined ? '' : ok ? 'ok' : 'off'}>{status}</small>}</span>
        <svg className="acard-chev" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </summary>
      <div className="acard-b">{children}</div>
    </details>
  );
}

function SmsSection({ st, reload }: { st: AdminStatus; reload: () => void }) {
  const { toast } = useUi();
  const [f, setF] = useState({ token: '', username: '', source: '', adminPhone: '' });
  const [testPhone, setTestPhone] = useState('');
  const setTest = async (on: boolean) => {
    try {
      await api('/api/admin/sms-settings', { body: on ? { testPhone } : { testOff: true } });
      setTestPhone(''); reload();
      toast(on ? 'מצב בדיקה הופעל — הודעות יישלחו רק למספר הבדיקה' : 'מצב בדיקה כובה — הודעות יישלחו לתלמידים');
    } catch (e) { toast(errMsg(e)); }
  };
  const save = async () => {
    try { await api('/api/admin/sms-settings', { body: f }); setF({ token: '', username: '', source: '', adminPhone: '' }); reload(); toast('ההגדרות נשמרו'); }
    catch (e) { toast(errMsg(e)); }
  };
  return (
    <>
      <ACard icon="sms" tone="purple" title="שליחת SMS (019)" ok={st.sms.ready}
        status={st.sms.ready ? `מוגדר · ${st.sms.username} · שולח ${st.sms.source}` : 'עדיין לא מוגדר'}>
        <p className="sub">נשמר מוצפן. שדה ריק לא משנה את הערך הקיים.</p>
        <div className="frows">
          <label className="frow"><span>טוקן</span><input type="password" autoComplete="off" placeholder={st.sms.token ? `מוגדר (${st.sms.token})` : 'לא מוגדר'} value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} disabled={st.sms.fromEnv.token} /></label>
          <label className="frow"><span>שם משתמש</span><input autoComplete="off" placeholder={st.sms.username || 'לא מוגדר'} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} disabled={st.sms.fromEnv.username} /></label>
          <label className="frow"><span>שולח</span><input autoComplete="off" placeholder={st.sms.source || 'מספר או שם'} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} disabled={st.sms.fromEnv.source} /></label>
          <label className="frow"><span>טלפון מנהל</span><input type="tel" autoComplete="off" placeholder={st.sms.adminPhone || 'לדוחות'} value={f.adminPhone} onChange={(e) => setF({ ...f, adminPhone: e.target.value })} disabled={st.sms.fromEnv.adminPhone} /></label>
        </div>
        <div className="actions">
          <AsyncButton className="btn solid" onClick={save}>שמירה</AsyncButton>
          <AsyncButton className="btn ghost" busyText="שולח…" disabled={!st.sms.ready || !st.sms.adminPhone}
            onClick={() => api('/api/admin/sms-test', { body: {} }).then(() => toast('הודעת בדיקה נשלחה')).catch((e) => toast(errMsg(e)))}>
            הודעת בדיקה למנהל
          </AsyncButton>
        </div>
      </ACard>

      <ACard icon="test" tone="orange" title="מצב בדיקה" ok={!st.sms.testPhone}
        status={st.sms.testPhone ? `פעיל — הכל נשלח רק ל-${st.sms.testPhone}` : 'כבוי — ההודעות יוצאות לתלמידים'}>
        <Info>כשפעיל, כל שליחה (התחלה / לא ענו) שולחת הודעה לדוגמה אחת לכל נוסח — רק למספר הבדיקה. תלמידים לא מקבלים כלום.</Info>
        {st.sms.testPhone
          ? <div className="actions"><AsyncButton className="btn solid" onClick={() => setTest(false)}>כבה מצב בדיקה</AsyncButton></div>
          : (
            <div className="pw-line">
              <input className="search" type="tel" inputMode="tel" autoComplete="off" placeholder="נייד לבדיקה 05X-XXXXXXX" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} aria-label="מספר נייד לבדיקה" />
              <AsyncButton className="btn solid" disabled={!testPhone.trim()} onClick={() => setTest(true)}>הפעלה</AsyncButton>
            </div>
          )}
      </ACard>
    </>
  );
}

/** חלון שליחת העדכון בוואטסאפ: כפתור לכל נמען — פותח את הצ'אט שלו עם ההודעה כבר כתובה, נשאר רק ללחוץ "שלח" */
function WaSend({ wa }: { wa: { text: string; recipients: { name: string; phone: string }[] } }) {
  const [sent, setSent] = useState<number[]>([]);
  const missing = wa.recipients.some((x) => !x.phone);
  return (
    <>
      <p className="sub">לחיצה פותחת את WhatsApp עם ההודעה מוכנה. שולחים, חוזרים לכאן ולוחצים על הבא.</p>
      <pre className="wa-preview">{wa.text}</pre>
      <div className="wa-list">
        {wa.recipients.map((x, i) => (
          <a key={i} className={'btn sendb ' + (sent.includes(i) ? 'ghost' : 'wa')} target="_blank" rel="noreferrer"
            href={`https://wa.me/${x.phone}?text=${encodeURIComponent(wa.text)}`}
            onClick={() => setSent((s) => (s.includes(i) ? s : [...s, i]))}>
            {sent.includes(i) ? '✓ ' : <SendDot k="wa" />}{x.phone ? `שליחה אל ${x.name || x.phone}` : `${x.name ? x.name + ' — ' : ''}בחירת צ'אט ב-WhatsApp`}
          </a>
        ))}
      </div>
      {missing && <p className="sub">כדי שההודעה תיפתח ישר בצ&apos;אט הנכון, שמור את מספרי הטלפון בניהול ← מסך ראש הישיבה.</p>}
    </>
  );
}

/** עדכון ישיר: הודעה אישית לכל נמען, אחד אחרי השני (אפליקציית המזכירות מרווחת ביניהן); מי שנכשל — כפתור ידני */
/** "לעדכן גם בוואטסאפ?": עכשיו (הכפתור הראשי) או בתזמון ליום ושעה (משני) */
function UpdateChoice({ names, direct, close }: { names: string; direct: boolean; close: (v: unknown) => void }) {
  const tomorrow9 = () => { const d = new Date(Date.now() + 86400_000); return { d: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, t: '09:00' }; };
  const [sched, setSched] = useState(false);
  const [{ d, t }, setDt] = useState(tomorrow9);
  const leave = useDialogSub(sched, () => setSched(false));
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{2}:\d{2}$/.test(t);
  // הזמן שנבחר הוא שעון ישראל — נשלח כשעה מוחלטת
  const atIso = () => { const [y, mo, da] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number); const guess = Date.UTC(y, mo - 1, da, h, mi); const off = (z: number) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hour12: false, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(z)).reduce<Record<string, number>>((a, x) => { if (x.type !== 'literal') a[x.type] = Number(x.value); return a; }, {}); return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - z; }; return new Date(guess - off(guess - off(guess))).toISOString(); };
  const icon = (
    <span className="upd-ic" aria-hidden="true">
      <SendDot k="wa" />
      <svg className="upd-clock" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    </span>
  );
  if (sched) return (
    <div className="sched-view">
      <button type="button" className="sched-back" onClick={leave}>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        חזרה
      </button>
      {icon}
      <p className="sub">יום ושעה לשליחת העדכון ל{names || 'הנמענים'}. כל אחד יקבל את הנוסח שלו, בהפרש של כמה דקות בין אחד לשני.</p>
      <div className="sched upd-when">
        <input type="date" value={d} onChange={(e) => setDt((x) => ({ ...x, d: e.target.value }))} aria-label="תאריך" />
        <input type="time" value={t} onChange={(e) => setDt((x) => ({ ...x, t: e.target.value }))} aria-label="שעה" />
      </div>
      <button type="button" className="btn solid send-go sched-ok" disabled={!ok} onClick={() => close({ at: atIso() })}>תזמון</button>
    </div>
  );
  return (
    <div className="upd-choice">
      {icon}
      <p>{direct ? `תישלח הודעה אישית ל${names || 'נמענים'}, ישר מהמספר של מזכירות הגבוהה — אחת אחרי השנייה, בהפרש של כמה שניות.` : `תיפתח הודעה מוכנה ב-WhatsApp אל ${names || 'הנמענים'}.`}</p>
      <button type="button" className="btn solid send-go" onClick={() => close('now')}>{direct ? 'עדכן עכשיו' : 'כן, לעדכן'}</button>
      {direct && <button type="button" className="upd-later" onClick={() => setSched(true)}>או לתזמן ליום ושעה…</button>}
    </div>
  );
}

function WaDirectSend({ reviewId, wa }: { reviewId: number; wa: { text: string; recipients: { name: string; phone: string }[]; test?: string | null } }) {
  // בקשה אחת — השרת שולח לכולם ברקע. אפשר לסגור את החלון מיד; אם משהו ייכשל תקפוץ התראה בטלפון
  const [st, setSt] = useState<'busy' | 'ok' | string>('busy');
  useEffect(() => {
    let off = false;
    api(`/api/review/${reviewId}/wa`, { body: { kind: 'updates' } })
      .then(() => { if (!off) setSt('ok'); })
      .catch((e) => { if (!off) setSt(errMsg(e)); });
    return () => { off = true; };
  }, [reviewId]);
  const names = wa.recipients.map((x) => x.name || x.phone).join(' ו');
  return (
    <>
      {wa.test && <p className="sub"><b>מצב בדיקה:</b> כל ההודעות נשלחות רק למספר הבדיקה ({wa.test}), עם ציון למי היו אמורות להגיע.</p>}
      <div className="wa-list">
        {st === 'busy' ? <div className="btn ghost" aria-busy>שולח…</div>
          : st === 'ok' ? <div className="btn ghost wa-bg"><span><SendDot k="wa" /> ✓ בדרך אל {names}</span><span className="btn-sub">נשלח ברקע, אחד אחרי השני. אפשר לסגור. אם משהו ייכשל, תקפוץ התראה בטלפון</span></div>
          : wa.recipients.map((x, i) => (
            <a key={i} className="btn sendb wa" target="_blank" rel="noreferrer" href={`https://wa.me/${x.phone}?text=${encodeURIComponent(wa.text)}`}>
              <SendDot k="wa" />{x.name || x.phone} — שליחה ידנית<span className="btn-sub">{st}</span>
            </a>
          ))}
      </div>
    </>
  );
}

/** הכנסה / הוצאה של תלמיד מהביקורת = שינוי "מצב לימודים" במסד המרכזי (גוגל שיטס). אין שכבה נפרדת: מה שכאן הוא מה שבמסד */
function StudentsSection() {
  const { toast, dialog } = useUi();
  type S = { id: string; row: number; name: string; talmud: string; studyStatus: string; reason: string | null };
  type St = { value: string; counts: boolean };
  const [q, setQ] = useState('');
  const [list, setList] = useState<S[] | null>(null);
  const [statuses, setStatuses] = useState<St[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const run = async (text: string) => {
    setErr('');
    try { const r = await api<{ students: S[]; statuses: St[] }>(`/api/admin/students?q=${encodeURIComponent(text)}`); setList(r.students); setStatuses(r.statuses); }
    catch (e) { setErr(errMsg(e)); setList([]); }
  };
  const save = async (x: S, value: string) => {
    if (!value || value === x.studyStatus) return;
    const ok = await dialog({ title: 'שינוי במסד התלמידים', ok: 'עדכן במסד', body: <p>לשנות את מצב הלימודים של <b>{x.name}</b> מ-&quot;{x.studyStatus || 'ריק'}&quot; ל-&quot;{value}&quot;?<br />השינוי נכתב ישר למסד המרכזי (גוגל שיטס) ומשפיע על כל האפליקציות. ביקורת שכבר פתוחה לא תשתנה; מביקורת הבאה.</p> });
    if (!ok) return;
    try { await api('/api/admin/students', { body: { id: x.id, row: x.row, studyStatus: value } }); toast('המסד עודכן'); await run(q); }
    catch (e) { setErr(errMsg(e)); }
  };
  const inValue = statuses.find((s) => s.value === 'תלמיד')?.value || 'תלמיד';
  return (
    <ACard icon="db" tone="teal" title="הכנסה והוצאה מהביקורת" status="לפי מצב הלימודים במסד המרכזי" open>
      <Info>חפש תלמיד לפי שם או ת&quot;ז. מי שמצב הלימודים שלו נספר (תלמיד / בוקר בלבד / צהריים בלבד / ר&quot;מ) ותלמודו 00 או 02 — נכנס לביקורות. מה שמשתנה כאן משתנה ישר במסד.</Info>
      <form onSubmit={(e) => { e.preventDefault(); void run(q); }} className="actions" style={{ gap: 8 }}>
        <input className="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="שם או ת״ז" aria-label="חיפוש תלמיד" style={{ flex: 1 }} />
        <button className="btn solid" type="submit">חיפוש</button>
      </form>
      {err && <p className="emg-bad" role="alert">{err}</p>}
      {list && !list.length && !err && <p className="sub">{q.trim().length < 2 ? 'כתוב לפחות שתי אותיות.' : 'לא נמצא תלמיד כזה במסד.'}</p>}
      {list?.map((x) => {
        const sel = pick[x.id] ?? x.studyStatus;
        return (
          <div key={x.id + x.row} className="card" style={{ marginTop: 10 }}>
            <p style={{ margin: 0 }}><b>{x.name}</b> · תלמוד {x.talmud || '—'}</p>
            <p className="sub" style={{ margin: '2px 0 8px' }}>{x.reason ? <><Warn />לא בביקורת: {x.reason}</> : '✓ נכלל בביקורות'}</p>
            <div className="actions" style={{ gap: 8 }}>
              <select value={sel} onChange={(e) => setPick((p) => ({ ...p, [x.id]: e.target.value }))} aria-label="מצב לימודים" style={{ flex: 1 }}>
                {!statuses.some((s) => s.value === x.studyStatus) && <option value={x.studyStatus}>{x.studyStatus || '(ריק)'}</option>}
                {statuses.map((s) => <option key={s.value} value={s.value}>{s.value}{s.counts ? ' — בביקורת' : ' — לא בביקורת'}</option>)}
              </select>
              <AsyncButton className="btn solid" onClick={() => save(x, sel)} disabled={sel === x.studyStatus}>שמירה</AsyncButton>
            </div>
            {x.reason && !x.reason.startsWith('התלמוד') && <div className="actions"><AsyncButton className="btn ghost" onClick={() => save(x, inValue)}>הכנס לביקורת (מצב: {inValue})</AsyncButton></div>}
          </div>
        );
      })}
    </ACard>
  );
}

/** עדכונים בוואטסאפ שמחכים לשעתם (מופיע רק כשיש) — עם אפשרות ביטול */
function PendingWaUpdates() {
  const { toast, dialog } = useUi();
  type P = { id: number; review_id: number; number: number; at: string; name: string };
  const [list, setList] = useState<P[]>([]);
  const load = useCallback(() => { api<{ pending: P[] }>('/api/admin/wa-schedule').then((r) => setList(r.pending)).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  if (!list.length) return null;
  const when = (a: string) => new Date(a).toLocaleString('he-IL', { weekday: 'long', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jerusalem' });
  const reviews = [...new Set(list.map((x) => x.review_id))];
  return (
    <ACard icon="sms" tone="green" title="עדכונים מתוזמנים בוואטסאפ" status={`${list.length} הודעות`} open>
      {list.map((x) => <p key={x.id} className="sub" style={{ margin: '2px 0' }}>ביקורת #{x.number} · {x.name} · {when(x.at)}</p>)}
      {reviews.map((id) => (
        <AsyncButton key={id} className="btn ghost" onClick={async () => {
          if (!(await dialog({ title: 'ביטול העדכונים המתוזמנים', body: <p>לבטל את כל העדכונים המתוזמנים של הביקורת הזו?</p>, ok: 'בטל' }))) return;
          try { await api(`/api/review/${id}/wa-schedule`, { method: 'DELETE' }); toast('התזמון בוטל'); load(); } catch (e) { toast(errMsg(e)); }
        }}>ביטול התזמון (ביקורת #{list.find((x) => x.review_id === id)!.number})</AsyncButton>
      ))}
    </ACard>
  );
}

/** מנהל הקבוצה "איפה הביקורת": מקבל וואטסאפ אישי כשנפתחת ביקורת אמת, ומפרסם בקבוצה */
function AlertAdminCard() {
  const { toast } = useUi();
  const [a, setA] = useState<{ name: string; phone: string } | null>(null);
  useEffect(() => { api<{ alertAdmin?: { name: string; phone: string } | null }>('/api/admin/notify-list').then((r) => setA(r.alertAdmin || { name: '', phone: '' })).catch(() => setA({ name: '', phone: '' })); }, []);
  const save = async () => {
    try { const r = await api<{ alertAdmin?: { name: string; phone: string } | null }>('/api/admin/notify-list', { body: { alertAdmin: a } }); setA(r.alertAdmin || { name: '', phone: '' }); toast('נשמר'); }
    catch (e) { toast(errMsg(e)); }
  };
  return (
    <ACard icon="wa" tone="green" title="מנהל קבוצת &quot;איפה הביקורת&quot;" ok={a ? !!a.phone : undefined} status={!a ? 'טוען…' : a.phone ? `${a.name || 'מוגדר'} — יקבל עדכון בביקורת אמת` : 'עוד לא הוגדר'}>
      {a && <>
        <p className="sub">בפתיחת ביקורת אמת נשלח אליו וואטסאפ קצר (&quot;נחתה אצלנו עכשיו ביקורת – ישיבת מצפה יריחו&quot;), והוא מפרסם בקבוצה. במצב בדיקה — רק למספר הבדיקה.</p>
        <div className="wa-row">
          <label className="f">שם<input value={a.name} maxLength={40} onChange={(e) => setA({ ...a, name: e.target.value })} /></label>
          <label className="f">טלפון<input value={a.phone} maxLength={20} inputMode="tel" dir="ltr" placeholder="050-0000000" onChange={(e) => setA({ ...a, phone: e.target.value })} /></label>
        </div>
        <div className="actions"><AsyncButton className="btn solid" onClick={save}>שמירה</AsyncButton></div>
      </>}
    </ACard>
  );
}

/** הנמענים לעדכון בוואטסאפ אחרי סגירת ביקורת */
function WaRecipients() {
  const { toast } = useUi();
  type R = { name: string; phone: string; greet?: string };
  type G = { id: string; name: string };
  const [list, setList] = useState<R[] | null>(null);
  const [direct, setDirect] = useState(false);
  const [group, setGroup] = useState<G | null>(null);
  const [groups, setGroups] = useState<G[] | null>(null);
  const [gErr, setGErr] = useState('');
  useEffect(() => {
    api<{ recipients: R[]; group: G | null; direct: boolean }>('/api/admin/notify-list')
      .then((r) => { setList(r.recipients); setGroup(r.group); setDirect(r.direct); }).catch(() => setList([]));
  }, []);
  const loadGroups = async (fresh = false) => {
    setGErr('');
    try { const r = await api<{ groups?: G[]; groupsError?: string }>(`/api/admin/notify-list?g=${fresh ? 'fresh' : '1'}`); setGroups(r.groups || []); setGErr(r.groupsError || ''); }
    catch (e) { setGErr(errMsg(e)); }
  };
  const set = (i: number, k: keyof R, v: string) => setList((l) => l!.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const save = async () => {
    try { const r = await api<{ recipients: R[]; group: G | null }>('/api/admin/notify-list', { body: { recipients: list, group } }); setList(r.recipients); setGroup(r.group); toast('נשמר'); }
    catch (e) { toast(errMsg(e)); }
  };
  return (
    <ACard icon="wa" tone="green" title="וואטסאפ" ok={list ? direct : undefined}
      status={!list ? 'טוען…' : `${direct ? 'שליחה ישירה' : 'שליחה ידנית'} · ${list.length} נמענים לעדכון`}>
      {!list ? null : <>
      <p className="sub">{direct
        ? 'ההודעות יוצאות ישר מהמספר של מזכירות הגבוהה (דרך אפליקציית המזכירות): אחת בכל פעם, בהפרש של כמה שניות, וכל הודעה אישית.'
        : 'וואטסאפ ישיר עוד לא מחובר — ההודעות נפתחות ב-WhatsApp ושולחים ידנית.'}</p>

      <h3 style={{ margin: '16px 0 4px', fontSize: '1em' }}>קבוצה להודעת פתיחת ביקורת</h3>
      {direct ? (
        <>
          <p className="sub">נבחרה: <b>{group?.name || 'עוד לא נבחרה'}</b></p>
          {groups === null
            ? <AsyncButton className="btn" onClick={() => loadGroups()}>בחירת קבוצה</AsyncButton>
            : (
              <div className="grid">
                <label className="f">קבוצה
                  <select value={group?.id || ''} onChange={(e) => setGroup(groups.find((g) => g.id === e.target.value) || null)}>
                    <option value="">— בחירה —</option>
                    {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                </label>
                <div className="f" style={{ justifyContent: 'flex-end' }}><AsyncButton className="btn ghost" onClick={() => loadGroups(true)}>רענון הרשימה</AsyncButton></div>
              </div>
            )}
          {gErr && <p className="warn-ic">⚠ {gErr}</p>}
        </>
      ) : <p className="sub">בלי חיבור ישיר בוחרים את הקבוצה ב-WhatsApp בכל פעם.</p>}

      <h3 style={{ margin: '16px 0 4px', fontSize: '1em' }}>עדכון אחרי סגירת ביקורת</h3>
      <Info>אחרי סגירת ביקורת (ואישור ההתראה) תישאל אם לעדכן גם בוואטסאפ. כל אחד מקבל הודעה אישית: הפתיחה שלו, הסיכום והקישור. בפתיחה אפשר לכתוב {'{n}'} במקום מספר הביקורת; ריק = פתיחה אוטומטית לפי השם.</Info>
      {list.map((x, i) => (
        <div key={i} className="wa-row">
          <label className="f">שם<input value={x.name} maxLength={40} onChange={(e) => set(i, 'name', e.target.value)} /></label>
          <label className="f">טלפון<input value={x.phone} maxLength={20} inputMode="tel" dir="ltr" placeholder="050-0000000" onChange={(e) => set(i, 'phone', e.target.value)} /></label>
          <button className="btn ghost wa-del" onClick={() => setList((l) => l!.filter((_, j) => j !== i))} aria-label={`הסרת ${x.name || 'נמען'}`}>✕</button>
          <label className="f" style={{ gridColumn: '1 / -1' }}>פתיחה<input value={x.greet || ''} maxLength={200} placeholder={/ניר/.test(x.name) ? 'שלום הרב ניר, מה נשמע? שלחתי לך עכשיו את התוצאות של ביקורת #{n}…' : /יצחק/.test(x.name) ? 'שלום הרב, שלחתי לרב עכשיו את ביקורת #{n} שסגרתי.' : 'פתיחה אוטומטית לפי השם'} onChange={(e) => set(i, 'greet', e.target.value)} /></label>
        </div>
      ))}
      <div className="actions">
        <AsyncButton className="btn solid" onClick={save}>שמירה</AsyncButton>
        {list.length < 6 && <button className="btn ghost" onClick={() => setList((l) => [...l!, { name: '', phone: '', greet: '' }])}>+ נמען</button>}
      </div>
      </>}
    </ACard>
  );
}

/** מפתח Gemini — הבנת תשובות בניסוח חופשי וניסוח ההערה בגוף שלישי */
function GeminiKey() {
  const { toast } = useUi();
  const [st, setSt] = useState<{ configured: boolean; fromEnv: boolean } | null>(null);
  const [key, setKey] = useState('');
  const [res, setRes] = useState('');
  const load = useCallback(() => api<{ configured: boolean; fromEnv: boolean }>('/api/admin/ai').then(setSt).catch(() => setSt({ configured: false, fromEnv: false })), []);
  useEffect(() => { load(); }, [load]);
  const run = async (k: string) => {
    setRes('');
    try {
      const r = await api<{ result: { status: string | null; note: string } }>('/api/admin/ai', { body: { key: k } });
      setRes(`✓ עובד. לדוגמה, "2 - אני בחתונה של אחי בבני ברק" הובן כ: ${r.result.status || 'לא ברור'}${r.result.note ? `, הערה: "${r.result.note}"` : ''}`);
      if (k) { setKey(''); toast('המפתח נשמר'); load(); }
    } catch (e) {
      const m = errMsg(e);
      if (m.startsWith('המפתח תקין ונשמר')) { setRes(m); if (k) { setKey(''); load(); } }
      else setRes('✗ ' + m);
    }
  };
  return (
    <ACard icon="ai" tone="blue" title="בינה מלאכותית (Gemini)" ok={st ? st.configured : undefined} status={!st ? 'טוען…' : st.configured ? 'מוגדר מפתח' : 'עוד לא הוגדר מפתח'}>
      <Info>תשובות קצרות (1 / 2, "בישוב", "מחוץ לישוב") מסומנות מיד לפי הכללים הקבועים. תשובות בניסוח חופשי ממתינות, ובמסך הביקורת לוחצים "נתח הודעות" — כולן נשלחות ל-Gemini יחד, בקריאה אחת (יציב, ורחוק מהמכסה החינמית). הסיבה נכתבת בהערה בגוף שלישי. נשלח רק טקסט ההודעות — בלי שמות ובלי טלפונים. בלי מפתח — המערכת עובדת לפי הכללים הקבועים בלבד.</Info>
      {!st ? null : (
        <>
          {!st.fromEnv && (
            <label className="f">{st.configured ? 'החלפת מפתח' : 'מפתח API'}
              <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="AQ.… או AIza…" dir="ltr" autoComplete="off" />
            </label>
          )}
          <div className="actions">
            {!st.fromEnv && <AsyncButton className="btn solid" disabled={!key.trim()} onClick={() => run(key)}>בדיקה ושמירה</AsyncButton>}
            {st.configured && <AsyncButton className="btn" onClick={() => run('')}>בדיקת המפתח השמור</AsyncButton>}
          </div>
          {res && <p className={res.startsWith('✗') ? 'when-err' : 'sub'}>{res}</p>}
          <details className="howto">
            <summary>איך מקבלים מפתח (פעם אחת, חינם)</summary>
            <ol>
              <li>נכנסים ל-<b>aistudio.google.com</b> עם החשבון של קריית משה.</li>
              <li>לוחצים <b>Get API key</b> ← <b>Create API key</b>.</li>
              <li>מעתיקים את המפתח (מתחיל ב-AQ. או ב-AIza), מדביקים כאן ולוחצים &quot;בדיקה ושמירה&quot;.</li>
            </ol>
            <p className="sub">אם החשבון של הדומיין לא מאפשר — אפשר ליצור מפתח עם כל חשבון Google אחר.</p>
          </details>
        </>
      )}
    </ACard>
  );
}

/** קליטת תשובות SMS: הכתובת לאפליקציית ההעברה בטלפון של המזכירות, הוראות, וההודעות האחרונות שהגיעו */
function InboundSms() {
  const { toast, dialog } = useUi();
  type Row = { at: string; phone: string; text: string; student: string | null; parsed: string | null; result: string; via?: string | null; note?: string | null; channel?: string };
  type D = { url: string; recent: Row[]; last: string | null; window: { id: number; until: string } | null };
  const [d, setD] = useState<D | null>(null);
  const load = useCallback(() => api<D>('/api/admin/inbound').then(setD).catch((e) => toast(errMsg(e))), [toast]);
  useEffect(() => { load(); }, [load]);
  const copy = async () => { try { await navigator.clipboard.writeText(d?.url || ''); toast('הכתובת הועתקה'); } catch { toast('לא הצלחתי להעתיק — סמן והעתק ידנית'); } };
  const rotate = async () => {
    if (!(await dialog({ title: 'החלפת הכתובת', ok: 'החלף', body: <p>הכתובת הנוכחית תפסיק לעבוד מיד, וצריך יהיה להכניס את החדשה באפליקציה בטלפון. להמשיך?</p> }))) return;
    try { await api('/api/admin/inbound', { body: {} }); await load(); toast('נוצרה כתובת חדשה'); } catch (e) { toast(errMsg(e)); }
  };
  const RES: Record<string, string> = { applied: 'סומן', kept: 'כבר היה מסומן', unclear: 'לא ברור — לאישור', unknown: 'מספר לא מוכר', no_review: 'אין ביקורת פתוחה', multi: 'כמה תלמידים באותו מספר' };
  const when = (at: string) => new Date(at).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <ACard icon="inbox" tone="green" title="קליטת תשובות (SMS ווואטסאפ)" ok={d ? !!d.window : undefined}
      status={!d ? 'טוען…' : d.window ? `פתוחה עכשיו — עד ${when(d.window.until)}` : 'סגורה עכשיו'}>
      <Info>לביקורת פנימית בלבד (בביקורת אמת אין קליטת תשובות). הקליטה פתוחה רק כשיש ביקורת פנימית פתוחה, עד <b>24 שעות</b> אחרי ה-SMS האחרון שנשלח בה (התחלה / לא ענו). הודעה שמגיעה מחוץ לחלון הזה לא נשמרת בכלל. תלמיד שכותב שהוא בבית המדרש מסומן <b>נוכח</b>; תלמיד שעונה <b>1</b> או &quot;בישוב&quot; מסומן <b>בישוב</b>; <b>2</b> או &quot;מחוץ לישוב&quot; / &quot;לא בישוב&quot; מסומן <b>חסר</b>. רק מי שעדיין &quot;לא ענה&quot; — מי שכבר סימנת נוכח לא משתנה. תשובה לא ברורה מופיעה במסך הביקורת לאישור בלחיצה.</Info>
      {!d ? <p className="sub">טוען…</p> : (
        <>
          <p className="okline"><span className={'dot ' + (d.window ? 'on' : 'off')} aria-hidden="true" /><span>{d.window ? `הקליטה פתוחה עכשיו — עד ${when(d.window.until)}` : 'הקליטה סגורה עכשיו (אין ביקורת פנימית פתוחה עם SMS ב-24 השעות האחרונות)'}</span></p>
          <p className="okline"><span className={'dot ' + (d.last ? 'on' : 'off')} aria-hidden="true" /><span>{d.last ? `הודעה אחרונה מהטלפון הגיעה: ${when(d.last)}` : 'עוד לא הגיעה אף הודעה מהטלפון'}</span></p>
          <label className="f">הכתובת לאפליקציה בטלפון
            <input className="search" readOnly value={d.url} dir="ltr" onFocus={(e) => e.currentTarget.select()} />
          </label>
          <div className="actions">
            <button className="btn solid" onClick={copy}>העתק כתובת</button>
            <AsyncButton className="btn danger" onClick={rotate}>החלף כתובת</AsyncButton>
          </div>
          <details className="howto">
            <summary>איך מחברים את הטלפון של המזכירות (פעם אחת)</summary>
            <ol>
              <li>בטלפון של המזכירות (052-675-6675) נכנסים ל&quot;ביקורת&quot; כמנהל, לכאן, ולוחצים <a href="/downloads/bikoret-sms.apk" download><b>הורדת האפליקציה &quot;ביקורת – קליטת SMS&quot;</b></a>. זו אפליקציה שלנו (הקוד בתיקייה android במאגר של ביקורת), גרסה 1.9.8 (מסך מסודר בכרטיסים נפתחים; שומרת על עצמה ערה עם התראה קבועה "הקליטה פעילה", מדווחת כל 2 דקות, קולטת גם הודעות צ׳אט (RCS) ותשובות בוואטסאפ מההתראות ומשלימה מה שעוד על המסך, קריאה רטרואקטיבית שממשיכה לבד 24 שעות מהשעה שהוזנה, והתראה מהבהבת בחרדל על כל הודעה בצ׳אט וואטסאפ שבוחרים מרשימה — &quot;איפה הביקורת&quot; — ועוד צ׳אט לבדיקה). <b>מעבר מ-1.6 – 1.9:</b> מתקינים מעל, בלי למחוק. <b>מ-1.5:</b> קודם מוחקים את 1.5 ואז מתקינים (מפתח החתימה הוחלף). <b>מתג אפור ולא לחיץ</b> (גישה להתראות / מסך מלא)? הגדרות ← אפליקציות ← &quot;ביקורת – קליטת SMS&quot; ← ⋮ ← &quot;התר הגדרות מוגבלות&quot;, ואז המתגים לחיצים.</li>
              <li>פותחים את הקובץ שהורד ומתקינים. הטלפון ישאל אם לאפשר התקנה ממקור לא מוכר — מאשרים (זו האזהרה הרגילה לכל אפליקציה שלא מ-Google Play).</li>
              <li>כאן לוחצים <b>העתק כתובת</b>, פותחים את &quot;ביקורת – קליטת SMS&quot; ← <b>הדבקה</b> ← <b>שמירה ובדיקה</b>.</li>
              <li>באותו מסך: <b>אישור הרשאה</b> (לקבל SMS) ו<b>ביטול הגבלת סוללה</b>.</li>
              <li><b>וואטסאפ (לא חובה):</b> באותו מסך — <b>אישור גישה להתראות</b>, ומסמנים את &quot;ביקורת – קליטת SMS&quot;. האפליקציה קוראת רק את ההתראות של וואטסאפ שמופיעות על המסך (שיחות פרטיות, לא קבוצות) — היא לא מתחברת לוואטסאפ ולא נוגעת בחשבון או בחיבור של שירותי המזכירות. אפשר גם <b>אישור גישה לאנשי קשר</b>, כדי לזהות תלמיד ששמור אצלך בשם.</li>
              <li>המסך באפליקציה צריך להראות &quot;✓ מחובר ל&apos;ביקורת&apos;&quot;, &quot;✓ יש הרשאה לקבל SMS&quot; (ו-&quot;✓ קולט גם תשובות בוואטסאפ&quot;). זהו.</li>
            </ol>
            <Info>האפליקציה שואלת את המערכת לפני כל העברה אם הקליטה פתוחה — מחוץ לחלון של 24 השעות שום הודעה לא יוצאת מהטלפון. היא לא יכולה לקרוא את תיבת ההודעות ולא לשלוח SMS, רק לקבל הודעות חדשות. ההודעות ממשיכות להגיע לטלפון כרגיל.</Info>
          </details>
          <h3 className="h3">תשובות אחרונות שנקלטו</h3>
          {!d.recent.length ? <p className="sub">עוד לא נקלטה אף תשובה.</p> : (
            <div className="twrap"><table><tbody>
              {d.recent.map((r, i) => (
                <tr key={i}><td className="sub">{when(r.at)}</td><td>{r.channel === 'whatsapp' ? <SendDot k="wa" /> : <SendDot k="sms" />} {r.student || r.phone}</td><td>{r.text ? <>&quot;{r.text.slice(0, 40)}&quot;</> : <span className="sub">(התוכן לא נשמר)</span>}</td><td>{r.result === 'applied' ? `סומן ${r.parsed}` : RES[r.result] || r.result}{r.via === 'ai' ? ' · AI' : ''}{r.note ? ` · "${r.note}"` : ''}</td></tr>
              ))}
            </tbody></table></div>
          )}
          <div className="actions"><button className="btn ghost" onClick={load}>רענון</button></div>
        </>
      )}
    </ACard>
  );
}

/** קישור קבוע לראש הישיבה — צפייה בלבד, בלי סיסמה */
function RoshLink() {
  const { toast, dialog } = useUi();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { api<{ url: string }>('/api/admin/rosh-link').then((r) => setUrl(r.url)).catch(() => setUrl('')); }, []);
  const make = async (rotate: boolean) => {
    if (rotate) {
      const ok = await dialog({ title: 'החלפת הקישור', ok: 'החלף', body: <p>הקישור הנוכחי יפסיק לעבוד מיד, ותצטרך לשלוח לראש הישיבה את הקישור החדש. להמשיך?</p> });
      if (!ok) return;
    }
    try { const r = await api<{ url: string }>('/api/admin/rosh-link', { body: { rotate } }); setUrl(r.url); toast(rotate ? 'נוצר קישור חדש' : 'הקישור נוצר'); }
    catch (e) { toast(errMsg(e)); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url || ''); toast('הקישור הועתק'); } catch { toast('לא הצלחתי להעתיק — סמן את הקישור והעתק ידנית'); }
  };
  return (
    <ACard icon="link" tone="blue" title="קישור לראש הישיבה" ok={url === null ? undefined : !!url} status={url === null ? 'טוען…' : url ? 'קישור פעיל — צפייה בלבד' : 'עוד לא נוצר'}>
      <Info>קישור קבוע לצפייה בלבד בתוצאות הביקורות (בלי סיסמה, ובלי אפשרות לשנות כלום). מי שיש לו את הקישור — רואה.</Info>
      {url === null ? <p className="sub">טוען…</p> : url ? (
        <>
          <input className="search" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="הקישור לראש הישיבה" dir="ltr" />
          <div className="actions">
            <button className="btn solid" onClick={copy}>העתק קישור</button>
            <a className="btn" href={url} target="_blank" rel="noreferrer">פתח</a>
            <button className="btn sendb wa" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(url)}`, '_blank')}><SendDot k="wa" />שלח בוואטסאפ</button>
            <AsyncButton className="btn danger" onClick={() => make(true)}>החלף קישור</AsyncButton>
          </div>
        </>
      ) : (
        <div className="actions"><AsyncButton className="btn solid" onClick={() => make(false)}>צור קישור</AsyncButton></div>
      )}
    </ACard>
  );
}

function Passwords({ st, reload }: { st: AdminStatus; reload: () => void }) {
  const { toast, dialog } = useUi();
  const [pw, setPw] = useState({ user: '', admin: '' });
  const save = async (role: 'user' | 'admin') => {
    const label = role === 'user' ? 'סיסמת הכניסה' : 'סיסמת המנהל';
    const ok = await dialog({
      title: `שינוי ${label}`, ok: 'שמור',
      body: <p>כל מי שמחובר כרגע עם {label} הישנה ינותק ויצטרך להיכנס שוב עם החדשה.</p>,
    });
    if (!ok) return;
    try {
      await api('/api/admin/passwords', { body: { role, password: pw[role] } });
      setPw({ ...pw, [role]: '' }); reload();
      toast(`${label} נשמרה`);
      if (role === 'admin') window.location.href = '/';
    } catch (e) { toast(errMsg(e)); }
  };
  const Line = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
    <div className="okline"><span className={'dot ' + (ok ? 'on' : 'off')} aria-hidden="true" /><span>{ok ? '✓' : '⚠'} {children}</span></div>
  );
  return (
    <div>
      <Info>סיסמת כניסה — לכל מי שעושה ביקורות. סיסמת מנהל — נותנת גם גישה להגדרות, SMS ומחיקת ביקורות. שתיהן לפחות 6 תווים.</Info>
      <Line ok={st.passwords.user}>{st.passwords.user ? 'סיסמת כניסה מוגדרת' : 'סיסמת כניסה עוד לא הוגדרה — אף אחד לא יכול להיכנס עם סיסמה'}</Line>
      <Line ok={st.passwords.admin}>{st.passwords.admin ? 'סיסמת מנהל מוגדרת' : 'סיסמת מנהל עוד לא הוגדרה'}</Line>
      <div className="pw-rows">
        {(['user', 'admin'] as const).map((role) => (
          <label key={role} className="f pw-row">{role === 'user' ? 'סיסמת כניסה חדשה' : 'סיסמת מנהל חדשה'}
            <span className="pw-line">
              <PasswordInput value={pw[role]} onChange={(v) => setPw({ ...pw, [role]: v })} />
              <AsyncButton className="btn solid" disabled={pw[role].length < 6} onClick={() => save(role)}>שמור</AsyncButton>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function PasswordInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <span className="pw">
      <input type={show ? 'text' : 'password'} autoComplete="new-password" minLength={6} value={value}
        onChange={(e) => onChange(e.target.value)} spellCheck={false} autoCapitalize="off" />
      <button type="button" className="pw-eye" onClick={() => setShow(!show)}
        aria-label={show ? 'הסתר סיסמה' : 'הצג סיסמה'} aria-pressed={show}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
          {show && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </span>
  );
}


/** כפתור "סיום הביקורת" בתחתית רשימת התלמידים */
export function CloseReviewButton({ rv, counts }: { rv: ReviewState; counts: Record<string, number> }) {
  const { toast, dialog } = useUi();
  const r = rv.review;
  if (!r) return null;
  return (
    <div className="end-review no-print">
      <AsyncButton className="btn solid end-review-btn" busyText="סוגר…" onClick={() => closeReview({
        rv, counts, dialog, toast, meta: { date_heb: r.date_heb || '', time: r.time || '', type: r.type || 'פנימית' }, onDone: () => { rv.reload(); },
      })}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
        סיום הביקורת
      </AsyncButton>
    </div>
  );
}
