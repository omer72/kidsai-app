import { isNativeApp } from './platform.js';
import { fallbackAppVersion } from './insights.js';

// "1.0.19 (16)" from Capacitor App.getInfo(), or the version baked in by Vite.
export function formatAppVersion(info, fallback = '') {
  const version = String(info?.version ?? '').trim();
  const build = String(info?.build ?? '').trim();
  if (version && build) return `${version} (${build})`;
  return version || build || String(fallback || '').trim();
}

export async function currentAppVersion() {
  if (isNativeApp()) {
    try {
      const { App } = await import('@capacitor/app');
      const formatted = formatAppVersion(await App.getInfo(), fallbackAppVersion());
      if (formatted) return formatted;
    } catch {
      // Plugin not ready: the build-time version is still worth sending.
    }
  }
  return formatAppVersion(null, fallbackAppVersion());
}
