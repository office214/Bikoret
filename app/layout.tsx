import type { Metadata, Viewport } from 'next';
import { Assistant, Playpen_Sans_Hebrew, Rubik } from 'next/font/google';
import './globals.css';

// כמו בשירותי המזכירות: Assistant לטקסט, Rubik לכותרות
const assistant = Assistant({ subsets: ['hebrew', 'latin'], weight: ['400', '500', '600', '700', '800'], variable: '--font-sans', display: 'swap' });
const rubik = Rubik({ subsets: ['hebrew', 'latin'], weight: ['500', '600', '700'], variable: '--font-display', display: 'swap' });
const hand = Playpen_Sans_Hebrew({ subsets: ['hebrew'], weight: ['500', '700'], variable: '--font-hand', display: 'swap' });   // כתב יד עגול — להערות הדרכה

export const metadata: Metadata = {
  title: 'ביקורת נוכחות',
  description: 'ביקורת נוכחות — ישיבה גבוהה',
  appleWebApp: { capable: true, title: 'ביקורת' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

// מחיל את הגדרות התצוגה (גודל גופן / מצב כהה) לפני הציור — בלי הבהוב
// גודל גופן ומצב לילה הוסרו: גופן רגיל ותמיד תצוגה בהירה (גם כשהטלפון במצב כהה). מנקים בחירות ישנות שנשמרו
const prefsScript = `try{var d=document.documentElement;d.setAttribute('data-size','normal');localStorage.removeItem('bk_size');localStorage.removeItem('bk_theme');d.setAttribute('data-theme','light')}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl" data-theme="light" className={`${assistant.variable} ${rubik.variable} ${hand.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: prefsScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
