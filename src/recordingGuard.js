// A stuck iPhone session uploaded 2100 bytes after a real hold. A working take
// was 130673 bytes. Chrome's audio/mp4 is about 16KB/s, so a 0.45s "yes" is
// ~7.5KB and must still upload. Only a tiny file after a real hold is the
// stuck session: under 4000 bytes and the finger was down for at least 1s.
export const BROKEN_RECORDING_BYTES = 4000;
export const BROKEN_HOLD_MS = 1000;

export function isNativeIosPlatform(platform, isNative) {
  return platform === 'ios' && isNative === true;
}

export function nativeIosFromCapacitor(cap = globalThis.window?.Capacitor) {
  try {
    return isNativeIosPlatform(cap?.getPlatform?.(), cap?.isNativePlatform?.() === true);
  } catch {
    return false;
  }
}

// 'ok' uploads. 'broken' is a tiny file after a real hold. 'too-short' is an
// empty clip from a brief hold (the tap path already bails out before this).
export function recordingVerdict({ byteLength, heldMs } = {}) {
  const bytes = Number(byteLength);
  const held = Number(heldMs);
  const finiteBytes = Number.isFinite(bytes) && bytes > 0;
  const heldLong = Number.isFinite(held) && held >= BROKEN_HOLD_MS;
  if (heldLong && (!finiteBytes || bytes < BROKEN_RECORDING_BYTES)) return 'broken';
  if (!finiteBytes) return 'too-short';
  return 'ok';
}

// The restart-phone copy is only honest on a native iPhone, where a stuck
// WebKit audio session is a thing. Web and Android silence should say we
// couldn't hear them.
export function recordingFailureKey(verdict, nativeIos) {
  if (verdict === 'broken') {
    return nativeIos ? 'flowA.errors.recordingFailed' : 'flowA.errors.couldNotHear';
  }
  if (verdict === 'too-short') return 'flowA.errors.tooShort';
  return null;
}
