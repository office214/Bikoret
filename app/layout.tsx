import type { Metadata, Viewport } from 'next';
import { Assistant, Rubik } from 'next/font/google';
import './globals.css';
import ClaudeEdit from './ui/ClaudeEdit';

// כמו בשירותי המזכירות: Assistant לטקסט, Rubik לכותרות
const assistant = Assistant({ subsets: ['hebrew', 'latin'], weight: ['400', '500', '600', '700', '800'], variable: '--font-sans', display: 'swap' });
const rubik = Rubik({ subsets: ['hebrew', 'latin'], weight: ['500', '600', '700'], variable: '--font-display', display: 'swap' });

export const metadata: Metadata = {
  title: 'ביקורת נוכחות',
  description: 'ביקורת נוכחות — ישיבה גבוהה',
  appleWebApp: { capable: true, title: 'ביקורת' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [{ media: '(prefers-color-scheme: dark)', color: '#121821' }, { color: '#ffffff' }],
};

// מחיל את הגדרות התצוגה (גודל גופן / מצב כהה) לפני הציור — בלי הבהוב
const prefsScript = `try{var d=document.documentElement;d.setAttribute('data-size',localStorage.getItem('bk_size')||'normal');var t=localStorage.getItem('bk_theme');if(t)d.setAttribute('data-theme',t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl" className={`${assistant.variable} ${rubik.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: prefsScript }} />
      </head>
      <body>{children}<ClaudeEdit above="nav.tabs" /></body>
    </html>
  );
}
