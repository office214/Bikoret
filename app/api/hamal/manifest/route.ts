import { NextResponse } from 'next/server';

// "הוספה למסך הבית" מתוך החמ"ל — אפליקציה נפרדת שנפתחת ישר לחמ"ל (ולא לאפליקציית הביקורת)
export function GET() {
  return NextResponse.json({
    id: '/hamal', name: 'חמ״ל ביקורת אמת', short_name: 'חמ״ל', lang: 'he', dir: 'rtl',
    start_url: '/hamal', scope: '/hamal', display: 'standalone',
    background_color: '#ffffff', theme_color: '#1e3a5f',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } });
}
