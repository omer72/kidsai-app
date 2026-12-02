import { rmsFromTimeDomain } from './waveform.js';
import { storePlatform } from './platform.js';

// iOS (Safari/WKWebView) records audio/mp4. Recorded as one blob (start() with
// no timeslice), OpenAI decodes it badly: a known Whisper issue (transcript cut
// to a few words), and since gpt-transcribe every iPhone recording came back
// empty. Asking for a chunk every second (the documented community fix) makes
// WebKit emit regular fragments that decode in full.
export const RECORDER_TIMESLICE_MS = 1000;

let mediaRecorder = null;
let chunks = [];
let stream = null;

// Live input level meter (LiveWaveform), separate from the MediaRecorder
// above: it reads the same mic stream but never touches what is recorded.
let audioCtx = null;
let analyserNode = null;
let analyserSource = null;
let analyserData = null;

function setupLevelMeter(mediaStream) {
  // iOS WKWebView: a second AudioContext/MediaStreamSource reading the same
  // mic track that MediaRecorder is consuming has been observed (build 21,
  // TestFlight) to break MediaRecorder's capture entirely on iPhone, even
  // though it never touches audioCtx.destination. Recording is the one thing
  // that must never break, so iOS gets no level meter at all; getLevel()
  // reports null there and the UI falls back to its old fake animation.
  if (storePlatform() === 'ios') return;
  try {
    const AudioContextCtor = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext)
      : undefined;
    if (!AudioContextCtor) return;
    audioCtx = new AudioContextCtor();
    analyserSource = audioCtx.createMediaStreamSource(mediaStream);
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 256;
    // We smooth ourselves (src/waveform.js) so the analyser can hand us the
    // raw signal.
    analyserNode.smoothingTimeConstant = 0;
    // Connect to the analyser only, never to audioCtx.destination: this must
    // not play the mic back out of the speaker.
    analyserSource.connect(analyserNode);
    analyserData = new Uint8Array(analyserNode.frequencyBinCount);
    // iOS WKWebView can start a new AudioContext in "suspended" state even
    // from a user-gesture handler; resume() is a no-op if it's already running.
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  } catch {
    // No AnalyserNode available (or it threw): leave everything null so
    // getLevel() reports "unsupported" and the UI falls back to its old
    // fake animation. Recording itself is unaffected either way.
    teardownLevelMeter();
  }
}

function teardownLevelMeter() {
  try { analyserSource?.disconnect(); } catch {}
  try { analyserNode?.disconnect(); } catch {}
  try { audioCtx?.close(); } catch {}
  audioCtx = null;
  analyserNode = null;
  analyserSource = null;
  analyserData = null;
}

// Current mic input level (0..1, RMS), or null if no level meter is active
// (not recording, or the AnalyserNode could not be created).
export function getLevel() {
  if (!analyserNode || !analyserData) return null;
  analyserNode.getByteTimeDomainData(analyserData);
  return rmsFromTimeDomain(analyserData);
}

function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

export async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone not available on this device.');
  }
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = pickMimeType();
  mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  chunks = [];
  mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  mediaRecorder.start(RECORDER_TIMESLICE_MS);
  setupLevelMeter(stream);
}

export function stopRecording() {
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
      teardownLevelMeter();
      resolve(blob);
    };
    rec.onerror = (e) => {
      st?.getTracks().forEach((t) => t.stop());
      mediaRecorder = null;
      stream = null;
      chunks = [];
      teardownLevelMeter();
      reject(e.error || new Error('Recording error'));
    };
    try { rec.stop(); } catch (e) { reject(e); }
  });
}

export function cancelRecording() {
  teardownLevelMeter();
  if (!mediaRecorder) return;
  try { mediaRecorder.stop(); } catch {}
  stream?.getTracks().forEach((t) => t.stop());
  mediaRecorder = null;
  stream = null;
  chunks = [];
}
