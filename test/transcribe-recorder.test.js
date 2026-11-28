import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TRANSCRIBE_FALLBACK_MODEL,
  getTranscribeFallbackModel,
  transcribeWithFallback,
} from '../netlify/functions/transcribe.js';
import { audioFileName } from '../src/audioFile.js';

const file = new File([new Uint8Array(4000)], 'recording.mp4', { type: 'audio/mp4' });

function mockClient(texts) {
  const seen = [];
  return {
    seen,
    audio: { transcriptions: { create: async (params) => { seen.push(params); return { text: texts.shift() ?? '' }; } } },
  };
}

test('fallback model defaults to whisper-1 and can be turned off', () => {
  assert.equal(DEFAULT_TRANSCRIBE_FALLBACK_MODEL, 'whisper-1');
  assert.equal(getTranscribeFallbackModel({}), 'whisper-1');
  assert.equal(getTranscribeFallbackModel({ OPENAI_TRANSCRIBE_FALLBACK_MODEL: 'off' }), null);
  assert.equal(getTranscribeFallbackModel({ OPENAI_TRANSCRIBE_FALLBACK_MODEL: 'none' }), null);
  // No point retrying the same model.
  assert.equal(getTranscribeFallbackModel({ OPENAI_TRANSCRIBE_MODEL: 'whisper-1' }), null);
});

test('a non-empty gpt-transcribe result is used as is, one call', async () => {
  const client = mockClient(['  She threw her shoes.  ']);
  const logs = [];
  const r = await transcribeWithFallback({ client, file, language: 'en', env: {}, log: (l) => logs.push(l) });
  assert.deepEqual(r, { text: 'She threw her shoes.', model: 'gpt-transcribe' });
  assert.equal(client.seen.length, 1);
  assert.equal(client.seen[0].model, 'gpt-transcribe');
  assert.deepEqual(client.seen[0].languages, ['en']);
  assert.match(logs[0], /model=gpt-transcribe type=audio\/mp4 name=recording\.mp4 bytes=4000 lang=en chars=20$/);
});

test('an empty gpt-transcribe result retries once with whisper-1 and the singular language', async () => {
  const client = mockClient(['', 'היא זרקה את הנעליים']);
  const logs = [];
  const r = await transcribeWithFallback({ client, file, language: 'he', env: {}, log: (l) => logs.push(l) });
  assert.equal(r.text, 'היא זרקה את הנעליים');
  assert.equal(r.model, 'whisper-1');
  assert.equal(client.seen.length, 2);
  assert.equal(client.seen[1].model, 'whisper-1');
  assert.equal(client.seen[1].language, 'he');
  assert.equal('languages' in client.seen[1], false);
  assert.equal(client.seen[1].file, file);
  assert.match(logs[0], /fallback=whisper-1/);
  // The transcript itself is never logged.
  assert.equal(logs[0].includes('הנעליים'), false);
});

test('both empty still returns empty text (the app then says it could not hear)', async () => {
  const client = mockClient(['', '   ']);
  const r = await transcribeWithFallback({ client, file, language: 'en', env: {}, log: () => {} });
  assert.equal(r.text, '');
  assert.equal(client.seen.length, 2);
});

test('fallback off: one call only', async () => {
  const client = mockClient(['']);
  const r = await transcribeWithFallback({
    client, file, language: 'en', env: { OPENAI_TRANSCRIBE_FALLBACK_MODEL: 'off' }, log: () => {},
  });
  assert.equal(r.text, '');
  assert.equal(client.seen.length, 1);
});

test('upload file name matches the recorded container', () => {
  assert.equal(audioFileName('audio/mp4'), 'recording.mp4');
  assert.equal(audioFileName('audio/mp4;codecs=mp4a.40.2'), 'recording.mp4');
  assert.equal(audioFileName('audio/x-m4a'), 'recording.m4a');
  assert.equal(audioFileName('audio/webm;codecs=opus'), 'recording.webm');
  assert.equal(audioFileName('audio/ogg'), 'recording.ogg');
  assert.equal(audioFileName('audio/mpeg'), 'recording.mp3');
  assert.equal(audioFileName(''), 'recording.webm');
});

test('recorder starts with a 1s timeslice and keeps every non-empty chunk, including the last one', async () => {
  const started = [];
  class FakeRecorder {
    static isTypeSupported(t) { return t === 'audio/mp4'; }
    constructor(stream, opts) { this.mimeType = opts?.mimeType || ''; FakeRecorder.last = this; }
    start(timeslice) { started.push(timeslice); }
    stop() {
      // Spec order: a final dataavailable, then stop.
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob([new Uint8Array(0)]) });
        this.ondataavailable({ data: new Blob([new Uint8Array(700)]) });
        this.onstop();
      });
    }
  }
  const stopped = [];
  globalThis.MediaRecorder = FakeRecorder;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped.push(1) }] }) } },
  });
  const { startRecording, stopRecording, RECORDER_TIMESLICE_MS } = await import('../src/recorder.js');
  assert.equal(RECORDER_TIMESLICE_MS, 1000);
  await startRecording();
  assert.deepEqual(started, [1000]);
  FakeRecorder.last.ondataavailable({ data: new Blob([new Uint8Array(500)]) });
  const blob = await stopRecording();
  assert.equal(blob.size, 1200);
  assert.equal(blob.type, 'audio/mp4');
  assert.equal(stopped.length, 1, 'mic tracks stop only after the recorder has stopped');
});
