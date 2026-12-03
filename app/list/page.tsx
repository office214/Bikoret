import type { Metadata } from 'next';
import { getUser } from '@/lib/auth';
import { readCentralStudents, statusKind, type Student } from '@/lib/students';
import { PrintBar } from './PrintBar';

/** דף לתלייה בישיבה: כל התלמידים ולאיזה מוסד (00 / 02) כל אחד שייך — בביקורת אמת ההודעה אומרת (00) או (02).
 *  נבנה מחדש מהמסד המרכזי בכל פתיחה, כך שהוא תמיד מעודכן. */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'רשימת מוסדות 00 / 02', robots: { index: false } };

const ONLY: Record<string, string> = { morning: 'בוקר', afternoon: 'צהריים' };

export default async function ListPage({ searchParams }: { searchParams: Promise<{ print?: string }> }) {
  if (!(await getUser())) {
    return <div className="login"><div className="card"><h1>רשימת מוסדות</h1><p className="sub">יש להתחבר לאפליקציה קודם. <a href="/">כניסה</a></p></div></div>;
  }
  const { print } = await searchParams;
  let list: (Student & { only: string })[] = [];
  let err = '';
  try {
    const seen = new Set<string>();
    for (const s of await readCentralStudents()) {
      if (!['00', '02'].includes(s.talmud)) continue;
      const kind = statusKind(s.studyStatus);
      if (!kind || (s.id && seen.has(s.id))) continue;
      if (s.id) seen.add(s.id);
      list.push({ ...s, only: ONLY[kind] || '' });
    }
    list.sort((a, b) =>
      a.lastName.localeCompare(b.lastName, 'he', { sensitivity: 'base', numeric: true }) ||
      a.firstName.localeCompare(b.firstName, 'he', { sensitivity: 'base', numeric: true }));
  } catch (e) { err = e instanceof Error ? e.message : String(e); list = []; }

  const n00 = list.filter((s) => s.talmud === '00').length;
  const today = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date());

  return (
    <main className="tlist">
      <PrintBar auto={print === '1' && !err && list.length > 0} />
      <header className="tl-head">
        <h1>ביקורת אמת — לאיזה מוסד אני שייך?</h1>
        <p>בהודעת ביקורת אמת מופיע בסוגריים <b>(00)</b> או <b>(02)</b>. אם זה המספר שליד השם שלך — <b>הביקורת שלך, להגיע מיד עם תעודה מזהה!</b></p>
      </header>
      {err ? <p className="tl-err">לא הצלחתי לקרוא את מסד התלמידים: {err}</p> : (
        <ol className="tl-cols">
          {list.map((s) => (
            <li key={s.id || `${s.row}`}>
              <span className="tl-name">{s.lastName} {s.firstName}{s.only && <small> ({s.only})</small>}</span>
              <span className={'tl-tag t' + s.talmud}>{s.talmud}</span>
            </li>
          ))}
        </ol>
      )}
      <footer className="tl-foot">{list.length} תלמידים: {n00} ב-00, {list.length - n00} ב-02 · עודכן {today}</footer>
    </main>
  );
}
