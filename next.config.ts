import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // מזהה הגרסה — כדי שאפליקציה שפתוחה הרבה זמן תדע שעלתה גרסה חדשה (app/ui/update.tsx)
  env: { NEXT_PUBLIC_BUILD: (process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 12) },
};

export default nextConfig;
