// Pure level/smoothing math for LiveWaveform, kept out of recorder.js and
// primitives.jsx so it is testable without a real AudioContext or DOM.

// RMS (0..1) of a Uint8Array from AnalyserNode.getByteTimeDomainData().
// Byte values are centered at 128 (silence); 0 or 255 is a full-scale sample.
export function rmsFromTimeDomain(bytes) {
  if (!bytes || bytes.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < bytes.length; i++) {
    const v = (bytes[i] - 128) / 128;
    sumSquares += v * v;
  }
  return Math.sqrt(sumSquares / bytes.length);
}

// Exponential smoothing so the waveform doesn't jitter frame to frame.
// alpha closer to 1 tracks the raw level faster; closer to 0 is smoother/slower.
export function smoothLevel(prev, next, alpha = 0.35) {
  return prev + (next - prev) * alpha;
}

// Scrolls a new sample into a fixed-length history, oldest first (index 0),
// newest last — the same order LiveWaveform renders left to right.
export function pushLevel(history, value) {
  const next = history.slice(1);
  next.push(value);
  return next;
}
