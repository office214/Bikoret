import { db } from './db';
import { HttpError } from './http';
import { geminiKey, voiceNames } from './ai';

/*
 * סימון נוכחים בקול — הצד של השרת. כמה מבצעי ביקורת יכולים להקליט באותו זמן:
 *  - הסימון "נוכח" מותנה: רק אם התלמיד עדיין בסטטוס ההתחלתי (נבדק בשרת, בשורה אחת — בלי מרוץ בין טלפונים).
 *    אם בינתיים מישהו סימן אותו אחרת — חוזר מה מסומן עכשיו, והשם הולך ל"לבדיקה".
 *  - התמלול והכרטיסיות משותפים: כולם רואים הכל, וכרטיסייה שטופלה אצל אחד נעלמת אצל כולם.
 */

export type VoiceName = { n: string; r: 'ok' | 'check' | 'already' | 'undone'; id?: string; prev?: string };

async function openReview(reviewId: number) {
  const sql = await db();
  const [r] = await sql`select id, type from reviews where id = ${reviewId} and status = 'open'`;
  if (!r) throw new HttpError(409, 'הביקורת נסגרה — רענן את המסך');
  return { sql, real: String(r.type).startsWith('חיצונית') };
}

export async function voiceData(reviewId: number) {
  const sql = await db();
  const log = await sql`select id, by_name, dev, sess, at, text, names from voice_log where review_id = ${reviewId} order by sess, by_email, at, id limit 1000`;
  const items = await sql`select id, at, heard, ids, why, by_name from voice_items where review_id = ${reviewId} and not done order by at, id`;
  return {
    log: log.map((l) => ({ id: l.id, by: l.by_name, dev: l.dev || '', s: Number(l.sess), at: new Date(l.at).getTime(), text: l.text, names: l.names })),
    items: items.map((i) => ({ id: i.id, at: new Date(i.at).getTime(), heard: i.heard, ids: i.ids, why: i.why, by: i.by_name })),
  };
}

export const VOICE_BY = 'הקלטה';

/** "נוכח" רק אם עדיין בסטטוס ההתחלתי: פנימית — "לא ענה"; אמת — "חסר" בלי הערה */
export async function voiceMark(reviewId: number, studentId: string, email: string) {
  const { sql, real } = await openReview(reviewId);
  // מסומן כ"הקלטה" — כדי שהשורה תהבהב עם המשולש אצל כולם, כמו סימון מ-SMS
  const user = `${VOICE_BY} (${email})`;
  const rows = real
    ? await sql`update entries set status = 'נוכח', note = '', updated_at = clock_timestamp(), updated_by = ${user}
        where review_id = ${reviewId} and student_id = ${studentId} and status = 'חסר' and coalesce(note, '') = '' returning status`
    : await sql`update entries set status = 'נוכח', note = '', updated_at = clock_timestamp(), updated_by = ${user}
        where review_id = ${reviewId} and student_id = ${studentId} and status = 'לא ענה' returning status`;
  if (rows.length) return { ok: true as const, prev: real ? 'חסר' : 'לא ענה' };
  const [cur] = await sql`select status from entries where review_id = ${reviewId} and student_id = ${studentId}`;
  if (!cur) throw new HttpError(404, 'התלמיד לא נמצא');
  return { ok: false as const, status: String(cur.status) };
}

/** ביטול מהתמלול: מחזיר לסטטוס הקודם רק אם עדיין "נוכח" (לא נדרס סימון של מישהו אחר) */
export async function voiceUndo(reviewId: number, logId: number, idx: number, user: string) {
  const { sql } = await openReview(reviewId);
  return sql.begin(async (tx) => {
    const [l] = await tx`select names from voice_log where id = ${logId} and review_id = ${reviewId} for update`;
    const names = (l?.names || []) as VoiceName[];
    const x = names[idx];
    if (!x || x.r !== 'ok' || !x.id || !x.prev) throw new HttpError(409, 'כבר בוטל');
    await tx`update entries set status = ${x.prev}, updated_at = clock_timestamp(), updated_by = ${user}
      where review_id = ${reviewId} and student_id = ${x.id} and status = 'נוכח'`;
    names[idx] = { ...x, r: 'undone' };
    await tx`update voice_log set names = ${tx.json(names as never)} where id = ${logId}`;
    return { ok: true };
  });
}

export async function voiceLog(reviewId: number, u: { email: string; name: string }, sess: number, text: string, names: VoiceName[], dev = '') {
  const { sql } = await openReview(reviewId);
  const clean = names.slice(0, 20).map((x) => ({ n: String(x.n).slice(0, 60), r: x.r, ...(x.id ? { id: String(x.id) } : {}), ...(x.prev ? { prev: String(x.prev) } : {}) }));
  const [r] = await sql`insert into voice_log (review_id, by_email, by_name, dev, sess, text, names)
    values (${reviewId}, ${u.email}, ${u.name || u.email}, ${dev.slice(0, 40) || null}, ${Math.floor(sess)}, ${text.slice(0, 500)}, ${sql.json(clean as never)}) returning id`;
  return { id: r.id };
}

export async function voiceItem(reviewId: number, byName: string, heard: string, ids: string[], why: string) {
  const { sql } = await openReview(reviewId);
  if (!['amb', 'low', 'marked'].includes(why) || !ids.length) throw new HttpError(400, 'כרטיסייה לא תקינה');
  const clean = ids.slice(0, 6).map(String);
  const k = why + ':' + [...clean].sort().join(',');
  // אותו דבר שנאמר שוב (גם בטלפון אחר) — כרטיסייה אחת; אם כבר טופלה — נפתחת מחדש
  const [r] = await sql`insert into voice_items (review_id, k, heard, ids, why, by_name)
    values (${reviewId}, ${k}, ${heard.slice(0, 80)}, ${sql.json(clean as never)}, ${why}, ${byName})
    on conflict (review_id, k) do update set done = false, at = now(), heard = excluded.heard, by_name = excluded.by_name
    returning id`;
  return { id: r.id };
}

export async function voiceDone(reviewId: number, itemId: number) {
  const sql = await db();
  await sql`update voice_items set done = true where id = ${itemId} and review_id = ${reviewId}`;
  return { ok: true };
}

/**
 * זיהוי בעזרת Gemini: קטע הקלטה (WAV) + שמות התלמידים בביקורת — ומחזיר אילו תלמידים נאמרו.
 * ai:false — אין מפתח / הכל עמוס כרגע (המסך עובר לזיהוי של הדפדפן, אם יש).
 */
export async function voiceAiReady() {
  return { ready: !!(await geminiKey().catch(() => '')) };
}
/** השוואת שמות בעברית: בלי ניקוד, אותיות סופיות רגילות, ומרחק עריכה קטן */
const FIN: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
const heb = (s: string) => s.replace(/[\u0591-\u05C7]/g, '').replace(/[ךםןףץ]/g, (c) => FIN[c]).replace(/[^\u05D0-\u05EA ]/g, ' ').replace(/\s+/g, ' ').trim();
function close(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length] <= (Math.max(a.length, b.length) >= 5 ? 1 : 0) || (b.length >= 3 && a.startsWith(b.slice(0, 3)) && Math.abs(a.length - b.length) <= 2);
}

/* בדיקה שנייה, בלי AI: האם מה שנשמע (raw) באמת נשמע כמו התלמיד שה-AI בחר. אם לא — לא מסמנים, שולחים להכרעה */
const SND: Record<string, string> = { 'ח': 'כ', 'ק': 'כ', 'ט': 'ת', 'ש': 'ס', 'ע': 'א', 'ה': 'א', 'ו': '', 'י': '' };
const snd = (w: string) => w[0] + [...w.slice(1)].map((c) => SND[c] ?? c).join('');
const FILL = new Set(['גם', 'וגם', 'ו', 'את', 'פה', 'כאן', 'הוא', 'נמצא', 'נמצאים', 'הגיע', 'הגיעו', 'יש', 'נוכח', 'הרב', 'רב', 'ר'].map((w) => heb(w)));
const NICK: Record<string, string[]> = { 'משה': ['מוישי', 'מושי'], 'יצחק': ['איצי', 'איציק'], 'דוד': ['דודי'], 'אברהמ': ['אבי', 'אברמי'], 'יעקב': ['יענקי', 'קובי'], 'סמואל': ['שמוליק'], 'ישראל': ['שרוליק', 'שרולי'], 'מנכמ': ['מנדי'], 'אליהו': ['אלי'], 'יוספ': ['יוסי'], 'מרדכי': ['מוטי'], 'שלמה': ['שלומי'], 'יהודה': ['יודה'] };
function simWords(a: string, b: string) {
  const x = snd(a), y = snd(b);
  const d: number[] = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= y.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (x[i - 1] === y[j - 1] ? 0 : 1)); p = t; } }
  return 1 - d[y.length] / Math.max(x.length, y.length, 1);
}
/** כמה מה שנשמע מתאים לשם (0–1): כל מילה שנשמעה מול המילה הכי דומה בשם; גם רק שם משפחה / רק פרטי */
function nameSim(raw: string, first: string, last: string) {
  const said = heb(raw).split(' ').filter((w) => w && !FILL.has(w));
  if (!said.length) return 1;
  const f = heb(first), parts = [...heb(last).split(' '), ...f.split(' ')].filter(Boolean);
  for (const w of f.split(' ')) for (const k of NICK[heb(w).replace(/ש/g, 'ס')] || NICK[heb(w)] || []) parts.push(heb(k));
  // שם שנשמע כמילה אחת או מפוצל אחרת ("שילו" / "שי ליאור") — משווים גם את הכל כרצף אחד
  const joined = simWords(said.join(''), [heb(last), f].join('').replace(/ /g, '')), joined2 = simWords(said.join(''), [f, heb(last)].join('').replace(/ /g, ''));
  const per = said.reduce((t, w) => t + Math.max(...parts.map((p) => simWords(w, p))), 0) / said.length;
  return Math.max(per, joined, joined2);
}

export async function voiceAi(reviewId: number, audio: string, mime: string) {
  const { sql } = await openReview(reviewId);
  if (!audio) throw new HttpError(400, 'אין הקלטה');
  if (audio.length > 3_500_000) throw new HttpError(413, 'הקטע ארוך מדי');
  const rows = await sql<{ id: string; last_name: string; first_name: string }[]>`
    select student_id as id, last_name, first_name from entries where review_id = ${reviewId} order by last_name, first_name`;
  // שם משפחה שיש לכמה תלמידים — מסומן ב-* כדי שה-AI יקשיב לשם הפרטי
  const fam = new Map<string, number>();
  for (const r of rows) fam.set(r.last_name.trim(), (fam.get(r.last_name.trim()) || 0) + 1);
  // שני תלמידים עם אותו שם פרטי ומשפחה, ורק לאחד שם אמצעי ("דביר כהן" / "דביר ידידיה כהן") — הסבר מפורש ל-AI
  const notes: string[] = [];
  rows.forEach((a, i) => rows.forEach((b, j) => {
    if (i === j || heb(a.last_name) !== heb(b.last_name)) return;
    const fa = heb(a.first_name).split(' '), fb = heb(b.first_name).split(' ');
    if (fb.length > fa.length && fa.every((w, k) => w === fb[k])) {
      const extra = b.first_name.trim().split(/\s+/).slice(fa.length).join(' ');
      notes.push(`"${a.first_name} ${a.last_name}" (#${i + 1}) and "${b.first_name} ${b.last_name}" (#${j + 1}) are two different students: if "${extra}" was said → only #${j + 1}; if only "${a.first_name} ${a.last_name}" was said (without "${extra}") it could be either of them → return both #${i + 1} and #${j + 1}.`);
    }
  }));
  const out = await voiceNames(audio, mime, rows.map((r) => `${r.last_name} ${r.first_name}${(fam.get(r.last_name.trim()) || 0) > 1 ? ' *' : ''}`), notes);
  if (!out) return { ai: false as const };
  /** שני שמות שנאמרו ברצף ונקלטו כשם אחד ארוך ("אוריה עזרא אברהם אמרני"): אם המילים מתחלקות בדיוק לשני תלמידים — שניים */
  const split = (said: string): string[] | null => {
    const w = heb(said).split(' ').filter((x) => x && !FILL.has(x));
    if (w.length < 3) return null;
    const partsOf = (r: (typeof rows)[number]) => [...heb(r.first_name).split(' '), ...heb(r.last_name).split(' ')].filter(Boolean);
    // כל חלקי השם נמצאים במילים שעוד פנויות (כל מילה — לשם אחד בלבד)
    const fit = (parts: string[], taken: Set<number>) => {
      const used = new Set(taken);
      for (const p of parts) { const k = w.findIndex((x, i) => !used.has(i) && close(x, p)); if (k < 0) return null; used.add(k); }
      return used;
    };
    const full = rows.filter((r) => fit(partsOf(r), new Set()));
    const pairs: string[][] = [];
    for (let a = 0; a < full.length; a++) for (let b = a + 1; b < full.length; b++) {
      const pa = partsOf(full[a]), pb = partsOf(full[b]);
      const u1 = fit(pa, new Set()), u2 = u1 && fit(pb, u1);
      const v1 = fit(pb, new Set()), v2 = v1 && fit(pa, v1);
      if ((u2 && u2.size === w.length) || (v2 && v2.size === w.length)) pairs.push([full[a].id, full[b].id]);
    }
    return pairs.length === 1 ? pairs[0] : null;
  };
  const hits = out.names.flatMap((x) => {
    const two = x.present ? split(x.raw || x.heard) || (x.raw ? split(x.heard) : null) : null;
    if (two) return two.map((id) => { const r = rows.find((y) => y.id === id)!; return { kind: 'ok', ids: [id], heard: `${r.first_name} ${r.last_name}`, score: 1, off: false }; });
    let ids = [...new Set(x.i.map((n) => rows[n - 1]?.id).filter((id): id is string => !!id))];
    // בודקים מול מה שנאמר: בין התלמידים עם אותו שם משפחה — מי שכל השם הפרטי שלו נאמר (ואם לשניים — מי שנאמר לו יותר, כמו שם אמצעי)
    const words = heb(x.heard).split(' ').filter(Boolean);
    const fams = new Set(ids.map((id) => heb(rows.find((y) => y.id === id)!.last_name)));
    const group = rows.filter((r) => fams.has(heb(r.last_name)));
    if (group.length > 1) {
      const said = group.map((r) => { const f = heb(r.first_name).split(' ').filter(Boolean); return { id: r.id, n: f.length && f.every((p) => words.some((w) => close(w, p))) ? f.length : 0 }; });
      const top = Math.max(...said.map((s) => s.n));
      const best = said.filter((s) => s.n === top);
      if (top > 0 && best.length === 1) {
        ids = [best[0].id];
        // "דביר כהן" כשיש גם "דביר ידידיה כהן" (את השם האמצעי לא תמיד אומרים) — שניהם, להכרעה
        const f = heb(group.find((r) => r.id === best[0].id)!.first_name).split(' ');
        for (const r of group) {
          const g = heb(r.first_name).split(' ');
          if (g.length > f.length && f.every((w, k) => w === g[k])) ids.push(r.id);
        }
      }
    }
    // ה-AI בחר תלמיד אחד — אבל אם מה שנשמע לא דומה לשם שלו, לא מסמנים: להכרעה, יחד עם מי שהכי דומה למה שנשמע
    let sure = x.sure;
    if (ids.length === 1 && x.raw) {
      const r0 = rows.find((r) => r.id === ids[0])!;
      const mine = nameSim(x.raw, r0.first_name, r0.last_name);
      const others = rows.filter((r) => r.id !== r0.id).map((r) => ({ id: r.id, v: nameSim(x.raw!, r.first_name, r.last_name) })).sort((a, b) => b.v - a.v);
      if (mine < 0.62 || (others[0] && others[0].v > mine + 0.12)) {
        sure = false;
        // רק מי שבאמת נשמע דומה (קודם הכי דומה); הבחירה של ה-AI — רק אם יש בה משהו מהצליל. אין אף אחד — "לא ברשימה"
        ids = [...new Set([...others.filter((o) => o.v >= 0.6).slice(0, 2).map((o) => o.id), ...(mine >= 0.45 ? [ids[0]] : [])])];
      }
    }
    // ה-AI אמר שהשם לא ברשימה — אם בכל זאת יש מי שנשמע דומה (שם משפחה זהה וכו') — להכרעה; אין — "לא ברשימה"
    // כמה אפשרויות (למשל רק שם פרטי נקלט ברור): אם יש עוד צלילים (שם משפחה לא ברור) — משאירים רק את מי שהכי דומה לכל מה שנשמע. עדיין להכרעה
    if (ids.length > 1 && x.raw && heb(x.raw).split(' ').filter((w) => w && !FILL.has(w)).length >= 2) {
      const sc = ids.map((id) => { const r = rows.find((y) => y.id === id)!; return { id, v: nameSim(x.raw!, r.first_name, r.last_name) }; }).sort((a, b) => b.v - a.v);
      if (sc[0].v >= 0.62) { ids = sc.filter((o) => o.v >= sc[0].v - 0.1).map((o) => o.id); sure = false; }
    }
    const said = x.raw || x.heard;
    if (!ids.length && x.present && heb(said).split(' ').some((w) => w && !FILL.has(w))) {
      const sw = heb(said).split(' ').filter(Boolean);
      const sameLast = (r: (typeof rows)[number]) => heb(r.last_name).split(' ').every((p) => sw.some((w) => close(w, p)));
      ids = rows.map((r) => ({ id: r.id, v: nameSim(said, r.first_name, r.last_name), l: sameLast(r) })).filter((o) => o.v >= 0.6 || o.l)
        .sort((a, b) => b.v - a.v).slice(0, 2).map((o) => o.id);
      sure = false;
    }
    const kind = !ids.length ? 'low' : ids.length > 1 ? (sure === false && x.i.length <= 1 ? 'low' : 'amb') : sure ? 'ok' : 'low';
    return [{ kind, ids, heard: x.raw && sure === false ? x.raw : x.heard, score: 1, off: !x.present }];
  });
  return { ai: true as const, text: out.text, hits };
}

/** תיקון בקול ("פלוני לא פה"): מי שמסומן "נוכח" חוזר לסטטוס ההתחלתי (פנימית — "לא ענה", אמת — "חסר") */
export async function voiceUnmark(reviewId: number, studentId: string, email: string) {
  const { sql, real } = await openReview(reviewId);
  const back = real ? 'חסר' : 'לא ענה';
  const rows = await sql`update entries set status = ${back}, note = '', updated_at = clock_timestamp(), updated_by = ${`${VOICE_BY} (${email})`}
    where review_id = ${reviewId} and student_id = ${studentId} and status = 'נוכח' returning status`;
  return { ok: rows.length > 0 };
}
