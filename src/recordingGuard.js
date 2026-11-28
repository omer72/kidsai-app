// Broken iPhone uploads were 2100 bytes. A working one was 130673 bytes.
// iOS writes mvhd duration 0 for both, so size is the check that separates them.
export const MIN_RECORDING_BYTES = 8000;

export function isRecordingTooSmall(byteLength) {
  const n = Number(byteLength);
  return !Number.isFinite(n) || n < MIN_RECORDING_BYTES;
}
