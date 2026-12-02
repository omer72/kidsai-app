import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TRANSCRIBE_FALLBACK_MODEL,
  WHISPER_SILENCE_HALLUCINATIONS,
  getTranscribeFallbackModel,
  isWhisperSilenceHallucination,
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

test('on iOS, no AudioContext is created and getLevel() stays null (build 21 hotfix)', async () => {
  let audioContextsCreated = 0;
  class FakeAudioContext {
    constructor() { audioContextsCreated++; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { frequencyBinCount: 8, getByteTimeDomainData() {} }; }
    close() {}
  }
  class FakeRecorder {
    static isTypeSupported(t) { return t === 'audio/mp4'; }
    constructor() {}
    start() {}
    stop() { queueMicrotask(() => this.onstop()); }
  }
  globalThis.MediaRecorder = FakeRecorder;
  globalThis.window = globalThis.window || {};
  globalThis.window.AudioContext = FakeAudioContext;
  globalThis.window.Capacitor = { getPlatform: () => 'ios' };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
  });
  const { startRecording, stopRecording, getLevel } = await import('../src/recorder.js');
  await startRecording();
  assert.equal(getLevel(), null);
  assert.equal(audioContextsCreated, 0, 'no AudioContext should be created on iOS');
  await stopRecording();
  delete globalThis.window.Capacitor;
});

test('iOS: a second recording in the same session still captures audio (build 22 regression)', async () => {
  // Reported by Omer: on iPhone the first recording after launching the app
  // works, every recording after it in the same session is empty — reset
  // only by fully closing and reopening the app. That is the signature of
  // WKWebView returning a silent track from a second getUserMedia() call
  // once the first recording's tracks were stopped.
  let getUserMediaCalls = 0;
  const started = [];
  class FakeRecorder {
    static isTypeSupported(t) { return t === 'audio/mp4'; }
    constructor(s, opts) { this.stream = s; this.mimeType = opts?.mimeType || ''; }
    start(timeslice) { started.push(timeslice); }
    stop() {
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob([new Uint8Array(900)]) });
        this.onstop();
      });
    }
  }
  const fakeTrack = { readyState: 'live', muted: false, stop() { this.readyState = 'ended'; } };
  const fakeStream = { getTracks: () => [fakeTrack], getAudioTracks: () => [fakeTrack] };
  globalThis.MediaRecorder = FakeRecorder;
  globalThis.window = globalThis.window || {};
  globalThis.window.Capacitor = { getPlatform: () => 'ios' };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => { getUserMediaCalls += 1; return fakeStream; } } },
  });
  const { startRecording, stopRecording, cancelRecording } = await import('../src/recorder.js');

  await startRecording();
  const first = await stopRecording();
  assert.equal(first.size, 900, 'first recording captures audio');
  assert.equal(getUserMediaCalls, 1);
  assert.equal(fakeTrack.readyState, 'live', 'iOS must not stop the mic tracks between recordings');

  await startRecording();
  const second = await stopRecording();
  assert.equal(second.size, 900, 'second recording in the same session still captures audio, not silence');
  assert.equal(getUserMediaCalls, 1, 'the second recording reuses the kept-alive stream instead of asking WKWebView again');

  cancelRecording();
  assert.equal(fakeTrack.readyState, 'ended', 'leaving the record screen still releases the mic');
  delete globalThis.window.Capacitor;
});

test('known whisper-1 silence phrases match only as a whole transcript', () => {
  const hits = [
    'Thank you for watching',
    '  THANKS FOR WATCHING!!!  ',
    'Thank you.',
    'Thank you',
    'Thanks.',
    'תודה רבה',
    'תודה שצפיתם.',
    'Gracias por ver el vídeo',
    'Subtítulos realizados por la comunidad de Amara.org',
  ];
  for (const phrase of hits) {
    assert.equal(isWhisperSilenceHallucination(phrase), true, phrase);
  }
  const misses = [
    'Thank you for watching my son throw his shoes',
    'She said thank you.',
    'היא אמרה תודה רבה',
    'Gracias por ver el video que te mandé',
    '',
    '   ',
  ];
  for (const phrase of misses) {
    assert.equal(isWhisperSilenceHallucination(phrase), false, phrase);
  }
  assert.ok(WHISPER_SILENCE_HALLUCINATIONS.includes('Thank you for watching'));
  assert.ok(WHISPER_SILENCE_HALLUCINATIONS.includes('תודה רבה'));
});

test('a silence hallucination from the fallback is dropped, not the primary', async () => {
  const logs = [];
  const fallbackHallucination = mockClient(['', 'Thank you for watching']);
  const dropped = await transcribeWithFallback({
    client: fallbackHallucination, file, language: 'en', env: {}, log: (l) => logs.push(l),
  });
  assert.equal(dropped.text, '');
  assert.equal(dropped.model, 'whisper-1');
  assert.equal(fallbackHallucination.seen.length, 2);
  assert.equal(logs.some((l) => l.includes('filtered=silence-hallucination')), true);
  assert.equal(logs.join('\n').includes('Thank you'), false);

  const primaryKept = await transcribeWithFallback({
    client: mockClient(['Thank you.']), file, language: 'en', env: {}, log: () => {},
  });
  assert.equal(primaryKept.text, 'Thank you.');
  assert.equal(primaryKept.model, 'gpt-transcribe');
});

test('a failed whisper-1 fallback returns the empty primary instead of throwing', async () => {
  const seen = [];
  const client = {
    seen,
    audio: {
      transcriptions: {
        create: async (params) => {
          seen.push(params);
          if (params.model === 'whisper-1') throw new Error('429 rate limit');
          return { text: '' };
        },
      },
    },
  };
  const logs = [];
  const r = await transcribeWithFallback({ client, file, language: 'en', env: {}, log: (l) => logs.push(l) });
  assert.equal(r.text, '');
  assert.equal(r.model, 'gpt-transcribe');
  assert.equal(seen.length, 2);
  assert.match(logs[0], /fallback=whisper-1 failed \(429 rate limit\) — using empty primary/);
  assert.equal(logs.some((l) => /model=gpt-transcribe /.test(l) && l.includes('chars=0')), true);
});
