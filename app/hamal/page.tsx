import type { Metadata } from 'next';
import HamalView from './HamalView';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'חמ״ל ביקורת אמת', manifest: '/api/hamal/manifest', referrer: 'no-referrer', robots: { index: false, follow: false } };

export default function HamalPage() {
  return <HamalView />;
}
