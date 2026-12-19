'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// משותף לביקורת ולחמ"ל: אחוז נוכחות עם קונפטי, ופס האותיות בצד

/* ---------- פס אותיות בצד + בועת אות בגלילה ---------- */

/** גובה הכותרת הנעוצה למעלה (כולל שורת הסינון) */
const topOffset = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hdr')) || 0;

/** האותיות מחולקות לשני צדי המסך: א–כ מימין, ל–ת משמאל — כל אות מקבלת פי שניים מקום ונוח יותר ללחוץ */
const splitAt = (l: string) => l < 'ל' && l >= 'א';
export function AlphaIndex({ letters, left, keep }: { letters: string[]; left: Map<string, number>; keep?: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const barR = useRef<HTMLDivElement>(null);
  const [act, setAct] = useState<'r' | 'l' | ''>('');
  const [bubble, setBubble] = useState('');
  const [active, setActive] = useState(false);
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flash = useCallback((l: string) => {
    setBubble(l);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setBubble(''), 650);
  }, []);

  // בזמן גלילה — בועה עם האות של הקטע הנוכחי
  useEffect(() => {
    let raf = 0;
    let lastY = window.scrollY;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const fast = Math.abs(window.scrollY - lastY) > 40;
        lastY = window.scrollY;
        if (!fast && !active) return;
        const hdr = topOffset();
        let cur = '';
        document.querySelectorAll<HTMLElement>('section[data-letter]').forEach((sec) => {
          if (sec.getBoundingClientRect().top - hdr <= 8) cur = sec.dataset.letter || '';
        });
        if (cur) flash(cur);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [flash, active]);

  const rightL = letters.filter(splitAt), leftL = letters.filter((l) => !splitAt(l));
  const pick = (clientY: number, side: 'r' | 'l') => {
    const el = side === 'r' ? barR.current : bar.current;
    const ls = side === 'r' ? rightL : leftL;
    if (!el || !ls.length) return;
    const r = el.getBoundingClientRect();
    const i = Math.min(ls.length - 1, Math.max(0, Math.floor(((clientY - r.top) / r.height) * ls.length)));
    const l = ls[i];
    // גוללים לתחילת הקטע ולא לכותרת: הכותרת דביקה, והמיקום שלה הוא מיקום ה"נעיצה" (סוף הקטע)
    const sec = document.querySelector<HTMLElement>(`section[data-letter="${CSS.escape(l)}"]`);
    if (sec) {
      const hdr = topOffset();
      window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - hdr, behavior: 'instant' });
    }
    flash(l);
  };

  // הפס מוצג ישירות תחת body (portal): <main> זז בקפיצה העדינה בקצה הגלילה (transform),
  // ורכיב fixed שנמצא בתוכו היה נמדד לפי <main> במקום לפי המסך — והאותיות היו מתפזרות
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // הפס יורד עד ממש מעל הכפתורים הצפים (נמדד, לא מספר קבוע): כל המקום הפנוי מנוצל לאותיות
  useEffect(() => {
    if (!bar.current && !barR.current) return;
    let raf = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const fabs = document.querySelector<HTMLElement>('.fabs');
        if (!fabs || !fabs.offsetParent) { bar.current?.style.removeProperty('--alpha-bottom'); barR.current?.style.removeProperty('--alpha-bottom'); return; }
        const v = `${Math.max(0, Math.round(window.innerHeight - fabs.getBoundingClientRect().top + 8))}px`;
        bar.current?.style.setProperty('--alpha-bottom', v); barR.current?.style.setProperty('--alpha-bottom', v);   // שני הצדדים באותו גובה
      });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    const mo = new MutationObserver(fit);       // הכפתור "לבדיקה" מופיע / נעלם
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', fit);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); window.removeEventListener('resize', fit); };
  }, [mounted, letters.length]);
  // keep: הרשימה המלאה ארוכה — הפס נשאר גם כשהסינון משאיר מעט אותיות (שלא ייעלם וייראה כמו תקלה)
  if ((!keep && letters.length < 4) || !letters.length || !mounted) return null;
  return createPortal(
    <>
      {([['r', barR, rightL], ['l', bar, leftL]] as const).map(([side, ref, ls]) => !!ls.length && (
        <div key={side} ref={ref} className={'alpha' + (side === 'r' ? ' r' : '') + (active && act === side ? ' active' : '')} aria-hidden="true"
          onPointerDown={(e) => { setActive(true); setAct(side); e.currentTarget.setPointerCapture(e.pointerId); pick(e.clientY, side); }}
          onPointerMove={(e) => { if (active && act === side) pick(e.clientY, side); }}
          onPointerUp={() => setActive(false)} onPointerCancel={() => setActive(false)}>
          {ls.map((l) => <span key={l} className={left.get(l) ? 'left' : 'done'}>{l}</span>)}
        </div>
      ))}
      <div className={'bubble' + (bubble ? ' show' : '')} aria-hidden="true">{bubble}</div>
    </>,
    document.body,
  );
}

/* ---------- אחוז נוכחות: עיגול שמתקדם מימין לשמאל, וקונפטי כשעוברים 85% ---------- */

const PASS = 0.85;

export function AttendanceTrack({ reviewId, present, total, loaded }: { reviewId: number; present: number; total: number; loaded: boolean }) {
  const ratio = total ? present / total : 0;
  const pct = Math.floor(ratio * 100); // עיגול כלפי מטה — שלא יוצג 85 לפני שבאמת עברנו
  const passed = ratio >= PASS;
  const [burst, setBurst] = useState(0);
  const prev = useRef<{ id: number; passed: boolean } | null>(null);

  useEffect(() => {
    if (!loaded || !total) return;
    const p = prev.current;
    // קונפטי רק במעבר מתחת ל-85% למעל, בתוך אותה ביקורת — לא בטעינה ולא כשנכנסים לביקורת שכבר עברה
    if (p && p.id === reviewId && !p.passed && passed) setBurst((b) => b + 1);
    prev.current = { id: reviewId, passed };
  }, [reviewId, passed, loaded, total]);

  return (
    <div className={'att' + (passed ? ' pass' : '')} role="img" aria-label={`אחוז נוכחות ${pct}%${passed ? ' — עובר' : ''}`}>
      {/* פס עבה שמתמלא מימין לשמאל, עם סימון היעד (85%), והאחוז בקצה */}
      <div className="att-track"><i style={{ width: `${ratio * 100}%` }} /><b className="att-goal" /></div>
      <b className="att-pct">{pct}%</b>
      {burst > 0 && <Confetti key={burst} />}
    </div>
  );
}

export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setOn(false); return; }
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth, H = window.innerHeight;
    c.width = W * dpr; c.height = H * dpr; ctx.scale(dpr, dpr);
    const colors = ['#2e7d32', '#43a047', '#fbc02d', '#1e88e5', '#e53935', '#8e24aa', '#ffffff'];
    const parts = Array.from({ length: 160 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
      vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 13 - 4,
      w: 5 + Math.random() * 5, h: 8 + Math.random() * 6,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      color: colors[(Math.random() * colors.length) | 0],
    }));
    const start = performance.now();
    const DUR = 2000;
    let raf = 0;
    const frame = (t: number) => {
      const k = (t - start) / DUR;
      ctx.clearRect(0, 0, W, H);
      ctx.globalAlpha = k > 0.7 ? Math.max(0, (1 - k) / 0.3) : 1;
      for (const p of parts) {
        p.vy += 0.38; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 2);
        ctx.restore();
      }
      if (k < 1) raf = requestAnimationFrame(frame); else setOn(false);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);
  return on ? <canvas ref={ref} className="confetti" aria-hidden="true" /> : null;
}

