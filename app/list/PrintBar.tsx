'use client';
import { useEffect } from 'react';

export function PrintBar({ auto }: { auto: boolean }) {
  useEffect(() => { if (auto) { const t = setTimeout(() => window.print(), 400); return () => clearTimeout(t); } }, [auto]);
  return (
    <div className="tl-bar no-print">
      <button className="btn solid" onClick={() => window.print()}>הדפס</button>
      <span className="sub">הרשימה נבנית מחדש מהמסד המרכזי בכל פתיחה — תמיד עדכנית.</span>
    </div>
  );
}
