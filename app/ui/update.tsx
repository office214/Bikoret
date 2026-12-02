'use client';

import { useEffect, useState } from 'react';

/*
 * האפליקציה המותקנת נשארת פתוחה שעות — ואז ממשיכה להריץ את הגרסה הישנה גם אחרי עדכון.
 * בודקים מדי פעם אם עלתה גרסה חדשה:
 * - כשחוזרים לאפליקציה (אחרי שהייתה ברקע) — מרעננים מיד, אם אין סימון שעוד נשמר. שום דבר לא זז מתחת לאצבע.
 * - בזמן עבודה — לא מרעננים לבד; מופיע פס קטן "עלתה גרסה חדשה — רענון".
 */
const MINE = process.env.NEXT_PUBLIC_BUILD || 'dev';

async function latest(): Promise<string | null> {
  try { return (await (await fetch('/api/version', { cache: 'no-store' })).json()).v || null; } catch { return null; }
}

export function useUpdate(busy: () => boolean) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (MINE === 'dev') return;
    let hiddenAt = 0;
    const check = async (back: boolean) => {
      const v = await latest();
      if (!v || v === MINE || v === 'dev') return;
      if (back && !busy()) location.reload();
      else setReady(true);
    };
    const onVis = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      check(hiddenAt > 0 && Date.now() - hiddenAt > 2000);
    };
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(() => { if (!document.hidden) check(false); }, 5 * 60_000);
    return () => { document.removeEventListener('visibilitychange', onVis); clearInterval(t); };
  }, [busy]);
  return ready;
}

export function UpdateBar({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <button className="banner update-bar no-print" onClick={() => location.reload()}>
      עלתה גרסה חדשה — <u>לחיצה לרענון</u>
    </button>
  );
}
