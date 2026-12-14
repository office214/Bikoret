'use client';
// לשונית "תוצאות": בדיוק המסך של ראש הישיבה (טבלה, מעקב תלמידים, כרטיסי ביקורת ותלמיד, הדפסה) — בלי ההתראות והבקשות שלו.
// מנהל יכול למחוק ביקורת מתוך כרטיס הביקורת. ולצד הלשוניות: "Claude" — חלון הבקשות לשינוי באפליקציה.
import { useEffect, useState } from 'react';
import RoshView from '../rosh/RoshView';
import { api, errMsg, useUi, Warn } from './kit';
import { Spark, Wordmark } from './ClaudeEdit';

export function Results({ admin }: { admin: boolean }) {
  const { dialog, toast } = useUi();
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<{ token: string | null }>('/api/results-token').then((r) => (r.token ? setToken(r.token) : setErr('אין גישה לתוצאות'))).catch((e) => setErr(errMsg(e))); }, []);
  if (err) return <div className="empty">{err}</div>;
  if (!token) return <div className="loading">טוען…</div>;
  const onDelete = admin ? async (r: { id: number; number: number; date_heb: string; total: number }) => {
    const ok = await dialog({
      title: `מחיקת ביקורת #${r.number}`, ok: 'מחק לצמיתות',
      body: <><p><Warn />הביקורת מ-{r.date_heb} ({r.total} תלמידים) ותוצאותיה יימחקו לצמיתות. אי אפשר לבטל.</p>
        <p className="sub">הביקורות שאחריה יקבלו מספר אחד פחות, כדי שהרצף יישמר.</p></>,
    });
    if (!ok) return false;
    try {
      const res = await api<{ renumbered: number }>(`/api/history/${r.id}`, { method: 'DELETE' });
      toast(`ביקורת #${r.number} נמחקה` + (res.renumbered ? ` · ${res.renumbered} ביקורות מוספרו מחדש` : ''));
      return true;
    } catch (e) { toast(errMsg(e)); return false; }
  } : undefined;
  return <RoshView token={token} embedded onDelete={onDelete} />;
}

/** הלשונית הרביעית (הכי משמאל): פותחת את החלון של Claude. מופיעה רק למי ש-Claude זמין לו */
export function ClaudeTab() {
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if ((window as unknown as { __ceReady?: boolean }).__ceReady) setReady(true);
    const r = () => setReady(true);
    const st = (e: Event) => setOpen(!!(e as CustomEvent).detail);
    addEventListener('claude-edit:ready', r); addEventListener('claude-edit:state', st);
    return () => { removeEventListener('claude-edit:ready', r); removeEventListener('claude-edit:state', st); };
  }, []);
  if (!ready) return null;
  return (
    <button type="button" role="tab" data-claude-tab aria-selected={open} className="claude-tab" onClick={() => dispatchEvent(new Event('claude-edit:toggle'))}>
      <span className="ct-sep" aria-hidden="true" /><span className="ct-ic"><Spark size={24} /></span><Wordmark height={12} />
    </button>
  );
}
