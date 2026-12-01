'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/*
 * נעילה בכל פתיחה: עוגיית הכניסה נשמרת בטלפון גם כשסוגרים את האפליקציה,
 * לכן מסמנים את הכניסה ב-sessionStorage — שנמחק כשהלשונית/האפליקציה נסגרת.
 * בנוסף ננעל אחרי שעה ברקע.
 */
const KEY = 'bk_open';
const HIDDEN_KEY = 'bk_hidden_at';
const IDLE_MS = 60 * 60_000;

/** נקרא ברגע השליחה של טופס הכניסה */
export function markOpened() {
  try { sessionStorage.setItem(KEY, '1'); sessionStorage.removeItem(HIDDEN_KEY); } catch {}
}

/** ניתוק: מוחק את עוגיית הכניסה. מסך הכניסה מוצג במקום, בלי לעבור לכתובת אחרת */
async function logout() {
  try { sessionStorage.removeItem(KEY); sessionStorage.removeItem(HIDDEN_KEY); } catch {}
  await fetch('/api/auth/logout', { method: 'POST', redirect: 'manual' }).catch(() => {});
}

export function LockGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'wait' | 'ok' | 'locked'>('wait');

  useEffect(() => {
    const lock = () => logout().then(() => setState('locked'));
    let opened = false;
    try { opened = sessionStorage.getItem(KEY) === '1'; } catch {}
    if (!opened) { lock(); return; }
    setState('ok');
    const onVis = () => {
      try {
        if (document.visibilityState === 'hidden') { sessionStorage.setItem(HIDDEN_KEY, String(Date.now())); return; }
        const at = Number(sessionStorage.getItem(HIDDEN_KEY) || 0);
        sessionStorage.removeItem(HIDDEN_KEY);
        if (at && Date.now() - at > IDLE_MS) lock();
      } catch {}
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (state === 'locked') return <div className="login"><LoginForm /></div>;
  return state === 'ok' ? <>{children}</> : null;
}

const NAME_KEY = 'bk_name';

/**
 * טופס הכניסה. המקלדת לא נפתחת לבד — כדי שאפשר יהיה ללחוץ ישר על Google.
 * Enter בשם עובר לסיסמה, Enter בסיסמה נכנס. השם האחרון נזכר במכשיר.
 */
export function LoginForm({ error }: { error?: ReactNode }) {
  const pw = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  useEffect(() => { try { setName(localStorage.getItem(NAME_KEY) || ''); } catch {} }, []);

  // בטלפון הדפדפן מחזיר לפעמים את הסמן לשדה (חזרה לדף, שחזור לשונית, מילוי אוטומטי)
  // ואז המקלדת קופצת. עד שהמשתמש נוגע במסך — מורידים כל פוקוס משדות.
  useEffect(() => {
    let touched = false;
    const blur = () => {
      const el = document.activeElement;
      if (!touched && el instanceof HTMLInputElement) el.blur();
    };
    const onTouch = () => { touched = true; };
    const onShow = () => { touched = false; blur(); };
    const onVis = () => { if (document.visibilityState === 'visible') onShow(); };
    const timers = [0, 150, 400, 900].map((ms) => setTimeout(blur, ms));
    document.addEventListener('focusin', blur);
    document.addEventListener('pointerdown', onTouch, true);
    document.addEventListener('keydown', onTouch, true);
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      timers.forEach(clearTimeout);
      document.removeEventListener('focusin', blur);
      document.removeEventListener('pointerdown', onTouch, true);
      document.removeEventListener('keydown', onTouch, true);
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <form className="card" method="post" action="/api/auth/password"
      onSubmit={() => { markOpened(); try { localStorage.setItem(NAME_KEY, name.trim()); } catch {} }}>
      <h1>ביקורת נוכחות</h1>
      <p className="sub">הקלד את שמך ואת סיסמת הכניסה</p>
      <label className="f" style={{ textAlign: 'right' }}>שם
        <input name="name" autoComplete="name" required maxLength={40} enterKeyHint="next"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pw.current?.focus(); } }} />
      </label>
      <label className="f" style={{ textAlign: 'right', marginTop: 10 }}>סיסמה
        <input ref={pw} name="password" type="password" autoComplete="current-password" required enterKeyHint="go" />
      </label>
      <button className="btn solid" type="submit" style={{ width: '100%', marginTop: 16 }}>כניסה</button>
      {error}
      <div className="or"><span>או</span></div>
      <a className="btn gbtn" href="/api/auth/login" onClick={markOpened} style={{ width: '100%' }}>
        <GoogleG />כניסת מנהל עם Google
      </a>
    </form>
  );
}

/** הלוגו של Google (ה-G בארבעת הצבעים, כפי שנדרש בכפתורי "כניסה עם Google") */
function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
