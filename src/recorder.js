import { Capacitor } from '@capacitor/core';
import { KidsitVoiceRecorder } from 'kidsit-voice-recorder';

// iOS uses AVAudioRecorder. WKWebView's MediaRecorder can stick until the
// phone is restarted and then upload a couple of KB. Android and the browser
// keep MediaRecorder: the bad session was iOS WebKit, and a second native
// recorder would be another thing to QA.
export function shouldUseNativeRecorder(platform, isNative) {
  return isNative === true && platform === 'ios';
}

let mediaRecorder = null;
let chunks = [];
let stream = null;
let native = false;

function useNative() {
  try {
    return shouldUseNativeRecorder(Capacitor.getPlatform(), Capacitor.isNativePlatform());
  } catch {
    return false;
  }
}

function permissionDenied(err) {
  const code = `${err?.code || ''} ${err?.message || ''}`;
  return code.includes('MISSING_PERMISSION');
}

function base64ToBlob(b64, type) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function startRecording() {
  if (useNative()) {
    try {
      await KidsitVoiceRecorder.startRecording();
    } catch (err) {
      if (permissionDenied(err)) {
        const denied = new Error('Microphone permission denied.');
        denied.name = 'NotAllowedError';
        throw denied;
      }
      throw err;
    }
    native = true;
    return;
  }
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
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

export function stopRecording() {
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
    return base64ToBlob(b64, result.mimeType || 'audio/mp4');
  } catch {
    return null;
  }
}

export function cancelRecording() {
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
