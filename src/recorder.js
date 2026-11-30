import { Capacitor } from '@capacitor/core';
import { KidsitVoiceRecorder } from 'kidsit-voice-recorder';

// iOS uses AVAudioRecorder. WKWebView's MediaRecorder can stick until the
// phone is restarted and then upload a couple of KB. Android and the browser
// keep MediaRecorder: the bad session was iOS WebKit, and a second native
// recorder would be another thing to QA.
export function shouldUseNativeRecorder(platform, isNative) {
  return isNative === true && platform === 'ios';
}

// The web recorder has no built-in cap. Three minutes is long enough for a
// story and is the same ceiling the native recorder uses, so a stuck finger
// cannot record forever on either path.
export const MAX_RECORDING_MS = 180_000;

let mediaRecorder = null;
let chunks = [];
let stream = null;
let native = false;
let maxTimer = null;
let onEnded = null;
let endedListener = null;
let pendingEndReason = null;
let pendingEndCode = null;

export function setRecordingEndedHandler(fn) {
  onEnded = typeof fn === 'function' ? fn : null;
}

// Set when the plugin or the 3-minute timer ends the take. The next stop
// consumes it so a phone call is not treated as a stuck microphone.
export function consumeRecordingEndReason() {
  const reason = pendingEndReason;
  const code = pendingEndCode;
  pendingEndReason = null;
  pendingEndCode = null;
  if (!reason && !code) return null;
  return { reason, code };
}

function useNative() {
  try {
    return shouldUseNativeRecorder(Capacitor.getPlatform(), Capacitor.isNativePlatform());
  } catch {
    return false;
  }
}

function errorText(err) {
  return `${err?.code || ''} ${err?.message || ''}`;
}

function permissionDenied(err) {
  return errorText(err).includes('MISSING_PERMISSION');
}

function base64ToBlob(b64, type) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

function clearMaxTimer() {
  clearTimeout(maxTimer);
  maxTimer = null;
}

function noteEnded(reason, code) {
  clearMaxTimer();
  pendingEndReason = reason || 'ended';
  pendingEndCode = code || null;
  onEnded?.(pendingEndReason);
}

function armMaxTimer() {
  clearMaxTimer();
  maxTimer = setTimeout(() => {
    maxTimer = null;
    noteEnded('maxDuration');
  }, MAX_RECORDING_MS);
}

function ensureEndedListener() {
  if (endedListener) return;
  endedListener = KidsitVoiceRecorder.addListener('recordingEnded', (event) => {
    noteEnded(event?.reason || 'ended', event?.code);
  }).catch(() => { endedListener = null; });
}

async function startWebRecording() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone not available on this device.');
  }
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = pickMimeType();
  mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  chunks = [];
  mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  // One blob. A timeslice makes WKWebView emit fragmented MP4 pieces that
  // do not concatenate into a file decoders accept.
  mediaRecorder.start();
  native = false;
  armMaxTimer();
}

export async function startRecording() {
  pendingEndReason = null;
  pendingEndCode = null;
  if (useNative()) {
    try {
      ensureEndedListener();
      await KidsitVoiceRecorder.startRecording();
      native = true;
      armMaxTimer();
      return;
    } catch (err) {
      if (permissionDenied(err)) {
        const denied = new Error('Microphone permission denied.');
        denied.name = 'NotAllowedError';
        throw denied;
      }
      if (errorText(err).includes('ALREADY_RECORDING')) {
        native = true;
        return;
      }
      // The plugin failed to start. The web recorder still works on iOS
      // WKWebView, which is what shipped before this plugin.
      console.error('native recorder failed, using MediaRecorder:', err?.code || err?.message || err);
    }
  }
  await startWebRecording();
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

export function stopRecording() {
  clearMaxTimer();
  if (native) {
    native = false;
    return stopNative();
  }
  return new Promise((resolve, reject) => {
    if (!mediaRecorder) return resolve(null);
    const rec = mediaRecorder;
    const st = stream;
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      st?.getTracks().forEach((t) => t.stop());
      mediaRecorder = null;
      stream = null;
      chunks = [];
      resolve(blob);
    };
    rec.onerror = (e) => {
      st?.getTracks().forEach((t) => t.stop());
      mediaRecorder = null;
      stream = null;
      chunks = [];
      reject(e.error || new Error('Recording error'));
    };
    try { rec.stop(); } catch (e) { reject(e); }
  });
}

async function stopNative() {
  try {
    const result = await KidsitVoiceRecorder.stopRecording();
    const b64 = result?.base64 || '';
    if (!b64) return null;
    // AVAudioRecorder writes an MPEG-4 AAC file. audio/mp4 is the type the
    // working iPhone upload used, and the name becomes recording.mp4.
    const blob = base64ToBlob(b64, result.mimeType || 'audio/mp4');
    if (result.durationMs != null && result.durationMs !== '') {
      blob.durationMs = Number(result.durationMs);
    }
    return blob;
  } catch {
    return null;
  }
}

export function cancelRecording() {
  clearMaxTimer();
  if (native) {
    native = false;
    KidsitVoiceRecorder.cancelRecording().catch(() => {});
    return;
  }
  if (!mediaRecorder) return;
  try { mediaRecorder.stop(); } catch {}
  stream?.getTracks().forEach((t) => t.stop());
  mediaRecorder = null;
  stream = null;
  chunks = [];
}
