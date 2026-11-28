// A stuck iPhone session uploaded 2100 bytes after a real hold. A working take
// was 130673 bytes. Chrome's audio/mp4 is about 16KB/s, so a 0.45s "yes" is
// ~7.5KB and must still upload. Only a tiny file after a real hold is the
// stuck session: under 4000 bytes and the finger was down for at least 1s.
export const BROKEN_RECORDING_BYTES = 4000;
export const BROKEN_HOLD_MS = 1000;

// Native AAC reports a real duration. 128kbps is about 16KB/s, so a short
// word is a few KB and must upload. Broken means the clock barely moved
// during a real hold, or the file is under 2.5KB.
export const NATIVE_BROKEN_DURATION_MS = 300;
export const NATIVE_BROKEN_BYTES = 2500;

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
// When durationMs is present it came from AVAudioRecorder, and that clock is
// the check. The web byte floor is not used, so a sub-second word still uploads.
export function recordingVerdict({ byteLength, heldMs, durationMs } = {}) {
  const bytes = Number(byteLength);
  const held = Number(heldMs);
  const finiteBytes = Number.isFinite(bytes) && bytes > 0;
  const heldLong = Number.isFinite(held) && held >= BROKEN_HOLD_MS;
  const duration = Number(durationMs);
  if (durationMs != null && durationMs !== '' && Number.isFinite(duration)) {
    const shortAudio = duration < NATIVE_BROKEN_DURATION_MS;
    const tinyFile = !finiteBytes || bytes < NATIVE_BROKEN_BYTES;
    if (heldLong && (shortAudio || tinyFile)) return 'broken';
    if (!finiteBytes) return 'too-short';
    return 'ok';
  }
  if (heldLong && (!finiteBytes || bytes < BROKEN_RECORDING_BYTES)) return 'broken';
  if (!finiteBytes) return 'too-short';
  return 'ok';
}

// The restart-phone copy is only honest on a native iPhone, where a stuck
// WebKit audio session is a thing. Web and Android silence should say we
// couldn't hear them. A phone call, unplugged headphones, or a media-services
// reset is not that stuck session: a short clip just asks them to try again.
export function recordingFailureKey(verdict, nativeIos, { systemEnded = false, failedToRecord = false } = {}) {
  if (failedToRecord) return 'flowA.errors.couldNotHear';
  if (verdict === 'broken' && systemEnded) return 'flowA.errors.tooShort';
  if (verdict === 'broken') {
    return nativeIos ? 'flowA.errors.recordingFailed' : 'flowA.errors.couldNotHear';
  }
  if (verdict === 'too-short') return 'flowA.errors.tooShort';
  return null;
}
