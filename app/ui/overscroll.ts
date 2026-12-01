'use client';

import { useEffect } from 'react';

/*
 * קפיצה עדינה בקצה הגלילה.
 * הקפיצה המובנית של הטלפון (בעיקר באייפון) חזקה מדי ואי אפשר לשנות את העוצמה שלה — לכן היא מבוטלת
 * ב-CSS (overscroll-behavior), ובמקומה:
 *   • משיכה מעבר לקצה — התוכן זז עד ~12 פיקסלים (בהתנגדות הולכת וגדלה) וחוזר כשעוזבים;
 *   • גלילה מהירה שמגיעה לקצה — "נקישה" קטנה של כמה פיקסלים.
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

    // משיכה לרענון (כמו בכרום — הרענון המובנה כבוי יחד עם הקפיצה): עיגול עם חץ שמתמלא; שחרור אחרי הסף מרענן את הדף
    const PTR_AT = 85;
    let ptr: HTMLDivElement | null = null;
    const ptrEl = () => {
      if (!ptr) {
        ptr = document.createElement('div');
        ptr.className = 'ptr';
        ptr.setAttribute('aria-hidden', 'true');
        ptr.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>';
        document.body.appendChild(ptr);
      }
      return ptr;
    };
    const showPtr = (amount: number) => {
      const el = ptrEl();
      const k = Math.min(1, amount / PTR_AT);
      el.style.opacity = String(k);
      el.style.transform = `translate(-50%, ${Math.round(k * 46)}px) rotate(${Math.round(k * 270)}deg)`;
      el.classList.toggle('ready', amount >= PTR_AT);
    };
    const hidePtr = () => { if (ptr) { ptr.style.opacity = '0'; ptr.style.transform = 'translate(-50%, 0)'; ptr.classList.remove('ready'); } };

    let lastY = 0, pull = 0, dir = 0, skip = false;
    const set = (px: number) => { if (reduce) return; const m = main(); if (m) { m.style.transition = 'none'; m.style.transform = px ? `translateY(${px}px)` : ''; } };
    const release = () => {
      const m = main();
      if (m && pull && !reduce) { m.style.transition = 'transform .28s cubic-bezier(.2,.8,.3,1)'; m.style.transform = ''; }
      if (dir === 1 && pull >= PTR_AT && !skip) {
        ptrEl().classList.add('spin');
        setTimeout(() => window.location.reload(), 150);
      } else hidePtr();
      pull = 0; dir = 0;
    };
    const start = (e: TouchEvent) => {
      lastY = e.touches[0].clientY; pull = 0; dir = 0;
      // לא מפס האותיות, לא מבועת הבחירה ולא מתוך חלון
      skip = !!(e.target as Element | null)?.closest?.('.alpha, .lp-pop, dialog');
    };
    const move = (e: TouchEvent) => {
      if (skip || locked() || e.touches.length !== 1) return;
      const y = e.touches[0].clientY, dy = y - lastY;
      lastY = y;
      // משיכה למטה כשנמצאים בראש הדף, או למעלה כשנמצאים בסוף
      const d = dy > 0 && atTop() ? 1 : dy < 0 && atBottom() ? -1 : 0;
      if (d && (!dir || d === dir)) { dir = d; pull += Math.abs(dy); }
      else if (dir && Math.sign(dy) === -dir) pull = Math.max(0, pull - Math.abs(dy)); // חוזרים אחורה
      else if (!d) { if (pull) release(); return; }
      if (dir) set(dir * MAX * (1 - Math.exp(-pull / 90)));
      if (dir === 1) showPtr(pull);
    };

    // גלילה מהירה (אחרי שעזבו את האצבע) שמגיעה לקצה
    let sy = window.scrollY, st = performance.now(), v = 0;
    const onScroll = () => {
      const now = performance.now(), y = window.scrollY;
      const dt = now - st;
      if (dt > 0) v = (y - sy) / dt;
      sy = y; st = now;
      if (pull || locked() || reduce) return;
      const hitBottom = v > 0.8 && atBottom(), hitTop = v < -0.8 && atTop();
      if (!hitBottom && !hitTop) return;
      const m = main();
      if (!m?.animate) return;
      const a = Math.min(8, 2 + Math.abs(v) * 2) * (hitBottom ? -1 : 1);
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
    };
  }, []);
}
