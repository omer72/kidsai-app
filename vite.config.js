import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { readStoreVersion } from './scripts/store-version.mjs';

// Browser fallback for the insights payload. Native builds read the same
// version from App.getInfo() at send time.
const storeVersion = readStoreVersion();

// A worktree or CI checkout without a real .env would otherwise silently
// ship a build with an empty API base and RevenueCat keys (demo mode,
// broken purchases) — fail the production build instead.
// Netlify (it sets NETLIFY=true) runs this build to deploy the API functions and has
// none of these vars, so the guard is skipped there. App builds keep it.
const REQUIRED_PRODUCTION_ENV = [
  'VITE_API_BASE',
  'VITE_RC_IOS_KEY',
  'VITE_RC_ANDROID_KEY',
  'VITE_RC_ENTITLEMENT_ID',
];

export default defineConfig(({ mode }) => {
  if (mode === 'production' && process.env.NETLIFY !== 'true') {
    const env = loadEnv(mode, process.cwd(), '');
    const missing = REQUIRED_PRODUCTION_ENV.filter((key) => !env[key]);
    if (missing.length > 0) {
      throw new Error(
        `Missing required env var(s) for production build: ${missing.join(', ')}`
      );
    }
  }

  return {
    plugins: [react()],
    define: {
      __KIDSIT_APP_VERSION__: JSON.stringify(storeVersion),
    },
    server: { port: 5173 },
    build: { outDir: 'dist' },
  };
});
