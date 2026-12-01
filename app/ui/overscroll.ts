'use client';

import { useEffect } from 'react';

/*
 * קפיצה עדינה בקצה הגלילה.
 * הקפיצה המובנית של הטלפון (בעיקר באייפון) חזקה מדי ואי אפשר לשנות את העוצמה שלה — לכן היא מבוטלת
 * ב-CSS (overscroll-behavior), ובמקומה:
 *   • משיכה מעבר לקצה — התוכן זז עד ~12 פיקסלים (בהתנגדות הולכת וגדלה) וחוזר כשעוזבים;
 *   • גלילה מהירה שמגיעה לקצה — "נקישה" קטנה של כמה פיקסלים.
 * בראש הדף ההתנהגות המובנית חוזרת — כדי שמשיכה למטה תפעיל את הרענון של כרום.
 * הרכיב שזז הוא <main> בלבד; הכותרת והתפריט התחתון לא זזים.
 */
const MAX = 12;

export function useSoftOverscroll() {
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const main = () => document.querySelector('main') as HTMLElement | null;
    const atTop = () => window.scrollY <= 0;
    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
    const locked = () => document.body.style.overflow === 'hidden'; // חלון פתוח

    // רענון במשיכה — של כרום עצמו: בראש הדף מחזירים את ההתנהגות המובנית (שגם מפעילה את הרענון),
    // ובכל מקום אחר היא כבויה, כדי שהקפיצה החזקה בסוף הדף לא תחזור
    const root = document.documentElement;
    const native = () => {
      const v = atTop() && !locked() ? 'auto' : 'none';
      if (root.style.overscrollBehaviorY !== v) { root.style.overscrollBehaviorY = v; document.body.style.overscrollBehaviorY = v; }
    };
    native();

    let lastY = 0, pull = 0, dir = 0, skip = false;
    const set = (px: number) => { if (reduce) return; const m = main(); if (m) { m.style.transition = 'none'; m.style.transform = px ? `translateY(${px}px)` : ''; } };
    const release = () => {
      const m = main();
      if (m && pull && !reduce) { m.style.transition = 'transform .28s cubic-bezier(.2,.8,.3,1)'; m.style.transform = ''; }
      pull = 0; dir = 0;
      native();
    };
    const start = (e: TouchEvent) => {
      lastY = e.touches[0].clientY; pull = 0; dir = 0;
      native();
      // לא מפס האותיות, לא מבועת הבחירה ולא מתוך חלון
      skip = !!(e.target as Element | null)?.closest?.('.alpha, .lp-pop, dialog');
    };
    const move = (e: TouchEvent) => {
      if (skip || locked() || e.touches.length !== 1) return;
      const y = e.touches[0].clientY, dy = y - lastY;
      lastY = y;
      // משיכה למעלה כשנמצאים בסוף הדף (בראש הדף — הרענון של כרום)
      const d = dy < 0 && atBottom() && !atTop() ? -1 : 0;
      if (d && (!dir || d === dir)) { dir = d; pull += Math.abs(dy); }
      else if (dir && Math.sign(dy) === -dir) pull = Math.max(0, pull - Math.abs(dy)); // חוזרים אחורה
      else if (!d) { if (pull) release(); return; }
      if (dir) set(dir * MAX * (1 - Math.exp(-pull / 90)));
    };

    // גלילה מהירה (אחרי שעזבו את האצבע) שמגיעה לקצה
    let sy = window.scrollY, st = performance.now(), v = 0;
    const onScroll = () => {
      const now = performance.now(), y = window.scrollY;
      const dt = now - st;
      if (dt > 0) v = (y - sy) / dt;
      sy = y; st = now;
      native();
      if (pull || locked() || reduce) return;
      const hitBottom = v > 0.8 && atBottom();
      if (!hitBottom) return;
      const m = main();
      if (!m?.animate) return;
      const a = Math.min(8, 2 + Math.abs(v) * 2) * -1;
      m.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${a}px)` }, { transform: 'translateY(0)' }], { duration: 320, easing: 'ease-out' });
      v = 0;
    };

    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: true });
    document.addEventListener('touchend', release, { passive: true });
    document.addEventListener('touchcancel', release, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', release);
      document.removeEventListener('touchcancel', release);
      window.removeEventListener('scroll', onScroll);
      const m = main(); if (m) { m.style.transform = ''; m.style.transition = ''; }
      root.style.overscrollBehaviorY = ''; document.body.style.overscrollBehaviorY = '';
    };
  }, []);
}
