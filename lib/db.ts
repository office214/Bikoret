import postgres from 'postgres';
import { config } from './config';

type Sql = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { __sql?: Sql; __schema?: Promise<void> };

function client(): Sql {
  if (!config.databaseUrl) throw new Error('DATABASE_URL לא מוגדר');
  if (!globalForDb.__sql) {
    const local = /localhost|127\.0\.0\.1|\/tmp|host=\//.test(config.databaseUrl);
    globalForDb.__sql = postgres(config.databaseUrl, {
      max: 5,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false, // תואם ל-connection pooler של Neon
      ssl: local ? false : 'require',
      onnotice: () => {},
    });
  }
  return globalForDb.__sql;
}

const SCHEMA = `
create table if not exists reviews (
  id          serial primary key,
  number      integer unique,
  status      text not null default 'open' check (status in ('open','closed')),
  session     text not null default '',
  type        text not null default 'פנימית',
  date_heb    text not null default '',
  time        text not null default '',
  total       integer,
  present     integer,
  bishuv      integer,
  chaser      integer,
  lo_ana      integer,
  nirsham     integer,
  pct         numeric,
  passed      boolean,
  imported    boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  text,
  closed_at   timestamptz,
  closed_by   text
);
create unique index if not exists reviews_one_open on reviews ((status)) where status = 'open';

create table if not exists entries (
  review_id    integer not null references reviews(id) on delete cascade,
  student_id   text not null,
  last_name    text not null default '',
  first_name   text not null default '',
  phone        text not null default '',
  lang         text not null default '',
  talmud       text not null default '',
  study_status text not null default '',
  status       text not null,
  updated_at   timestamptz not null default now(),
  updated_by   text,
  primary key (review_id, student_id)
);
-- הערה קצרה לתלמיד "חסר" (למה לא נכח) — מוצגת במסך ובהדפסה
alter table entries add column if not exists note text not null default '';
-- ביקורת שנסגרה במצב בדיקה (מספר בדיקה ל-SMS/וואטסאפ היה מוגדר) — מסומנת "בדיקה" במסכים
alter table reviews add column if not exists test boolean not null default false;
create index if not exists entries_student on entries (student_id);
create index if not exists entries_updated on entries (review_id, updated_at);

create table if not exists sms_log (
  id          serial primary key,
  review_id   integer,
  kind        text not null,
  student_id  text,
  phone       text,
  ok          boolean not null,
  error       text,
  created_at  timestamptz not null default now(),
  sent_by     text
);
create index if not exists sms_log_review on sms_log (review_id, kind, created_at);
alter table sms_log add column if not exists channel text; -- null = SMS, 'whatsapp' = ווטסאפ ישיר

-- תלמידים שבגיליון הישן לא היו "תלמיד" (בוגר / צבא / עזבו): בביקורות המיובאות לא מניחים שנכחו אחרי הרישום האחרון שלהם
create table if not exists import_left (student_id text primary key);

create table if not exists app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- מכשירים שמקבלים התראות (Web Push): rosh = המחשב של ראש הישיבה, admin = הטלפון של המזכירות
create table if not exists push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now()
);
create table if not exists push_devices (
  endpoint   text not null,
  role       text not null check (role in ('rosh','admin')),
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  primary key (endpoint, role)
);
-- העברה חד-פעמית של ההרשמות הישנות (כולן של ראש הישיבה)
with m as (delete from push_subs returning *)
insert into push_devices (endpoint, role, p256dh, auth, ua, created_at)
select endpoint, 'rosh', p256dh, auth, ua, created_at from m on conflict do nothing;

-- בקשות של ראש הישיבה לבצע ביקורת במועד מסוים
create table if not exists review_requests (
  id          serial primary key,
  at          timestamptz not null,          -- המועד הנוכחי (המבוקש / המוצע / המאושר)
  asked_at    timestamptz not null,          -- המועד שראש הישיבה ביקש במקור
  note        text not null default '',      -- הערה של ראש הישיבה
  reply       text not null default '',      -- הערה של המזכירות (עם הצעה למועד אחר)
  status      text not null check (status in ('pending','counter','approved','cancelled','done')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  text,
  reminded_at timestamptz
);
create index if not exists review_requests_active on review_requests (status, at);

-- תשובות SMS של תלמידים, שמגיעות מאפליקציית ההעברה בטלפון של המזכירות
create table if not exists sms_inbox (
  id          serial primary key,
  at          timestamptz not null default now(),
  phone       text not null,                 -- המספר שממנו הגיעה ההודעה (כפי שהגיע)
  text        text not null default '',
  review_id   integer references reviews(id) on delete set null,
  student_id  text,
  student     text,                          -- שם התלמיד (לתצוגה)
  parsed      text,                          -- מה זוהה: בישוב / חסר / ריק = לא ברור
  result      text not null,                 -- applied / kept / unclear / unknown / no_review / multi
  prev_status text,
  handled     boolean not null default false -- טופל ידנית (תשובה לא ברורה)
);
create index if not exists sms_inbox_review on sms_inbox (review_id, at desc);
alter table sms_inbox add column if not exists via text; -- ai / rules: מי זיהה את התשובה
alter table sms_inbox add column if not exists note text;
alter table sms_inbox add column if not exists channel text not null default 'sms'; -- sms / whatsapp
-- תור ל-Gemini: תשובה שלא נבדקה כי Gemini היה עמוס / במכסה — נבדקת שוב לפי הקצב ש-Google מאפשר
alter table sms_inbox add column if not exists ai_wait boolean not null default false;
alter table sms_inbox add column if not exists ai_tries int not null default 0;
alter table sms_inbox add column if not exists ai_lease timestamptz;
create index if not exists sms_inbox_ai_wait on sms_inbox (at) where ai_wait;
-- העוזר האישי (שלט רחוק): SMS שהגיעו לטלפון המזכירות, רק כשהקריאה מופעלת שם. נמחקים אחרי 7 ימים
create table if not exists assistant_sms (
  id    serial primary key,
  at    timestamptz not null default now(),
  phone text not null,
  text  text not null
);
create index if not exists assistant_sms_at on assistant_sms (at desc);
-- מד קצב: כל קריאה ל-Gemini, וחסימה זמנית של דגם (כש-Google אומר "לחכות X שניות")
create table if not exists ai_calls (at timestamptz not null default now(), model text not null);
create index if not exists ai_calls_at on ai_calls (model, at);
create table if not exists ai_block (model text primary key, until timestamptz not null);

-- חמ"ל ביקורת אמת: מי מתקשר לאיזה תלמיד ומה הוא אמר (שורה אחת לכל תלמיד — העדכון האחרון)
create table if not exists hamal_calls (
  review_id  integer not null references reviews(id) on delete cascade,
  student_id text not null,
  caller_id  text not null,
  caller     text not null,
  state      text not null default 'calling',   -- calling / coming / noanswer / cant / other
  note       text not null default '',
  at         timestamptz not null default now(),
  primary key (review_id, student_id)
);
update hamal_calls set state = 'cant' where state in ('bishuv', 'away');
-- SMS ל"לא ענו" בשעה שנבחרה (אחד לכל ביקורת; נשלח פעם אחת — done_at מתעדכן לפני השליחה)
create table if not exists sms_schedule (
  review_id  integer primary key references reviews(id) on delete cascade,
  kind       text not null default 'noanswer',
  at         timestamptz not null,
  by_user    text not null,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  result     text
);
-- עדכון בוואטסאפ אחרי סגירת ביקורת בשעה שנבחרה: שורה לכל נמען (מרווחים ביניהם); נשלח פעם אחת — done_at מתעדכן לפני השליחה
create table if not exists wa_update_schedule (
  id         serial primary key,
  review_id  integer not null references reviews(id) on delete cascade,
  at         timestamptz not null,
  rcpt       jsonb not null,
  origin     text not null,
  by_user    text not null,
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  result     text
);
create table if not exists hamal_tries (ip text not null, at timestamptz not null default now(), ok boolean not null);

-- סימון בקול: התמלול (שורה לכל משפט שנשמע) וכרטיסיות "לבדיקה" — משותפים לכל מי שעושה את הביקורת
create table if not exists voice_log (
  id         serial primary key,
  review_id  integer not null references reviews(id) on delete cascade,
  by_email   text not null,
  by_name    text not null,
  sess       bigint not null,                 -- תחילת ההקלטה (ms) — התמלול מחולק להקלטות
  at         timestamptz not null default now(),
  text       text not null,
  names      jsonb not null default '[]'
);
create index if not exists voice_log_review on voice_log (review_id, sess, at);
alter table voice_log add column if not exists dev text;
create table if not exists user_names (email text primary key, name text not null, at timestamptz not null default now());
create table if not exists voice_items (
  id         serial primary key,
  review_id  integer not null references reviews(id) on delete cascade,
  k          text not null,                   -- why + התלמידים: אותו דבר שנאמר שוב (גם ע"י אחר) — כרטיסייה אחת
  at         timestamptz not null default now(),
  heard      text not null,
  ids        jsonb not null,
  why        text not null,                   -- amb / low / marked
  by_name    text not null,
  done       boolean not null default false,
  unique (review_id, k)
);

create table if not exists audit_log (
  id         serial primary key,
  at         timestamptz not null default now(),
  user_email text,
  action     text not null,
  detail     jsonb
);
`;

/** מחזיר חיבור למסד, ומוודא פעם אחת לכל שרת שהטבלאות קיימות */
export async function db(): Promise<Sql> {
  const sql = client();
  if (!globalForDb.__schema) {
    globalForDb.__schema = sql
      .begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(872341)`;
        await tx.unsafe(SCHEMA);
      })
      .then(() => undefined)
      .catch((e) => {
        globalForDb.__schema = undefined;
        throw e;
      });
  }
  await globalForDb.__schema;
  return sql;
}

export async function audit(user: string, action: string, detail?: unknown) {
  try {
    const sql = await db();
    await sql`insert into audit_log (user_email, action, detail) values (${user}, ${action}, ${sql.json((detail ?? null) as never)})`;
  } catch {
    // רישום ביומן לא אמור להפיל פעולה
  }
}
