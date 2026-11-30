import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TRANSCRIBE_FALLBACK_MODEL,
  WHISPER_SILENCE_HALLUCINATIONS,
  audioDurationMs,
  getTranscribeFallbackModel,
  isWhisperSilenceHallucination,
  normalizeAppVersion,
  transcribeWithFallback,
} from '../netlify/functions/transcribe.js';
import transcribeHandler from '../netlify/functions/transcribe.js';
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
  assert.match(logs[0], /model=gpt-transcribe type=audio\/mp4 name=recording\.mp4 bytes=4000 durationMs=unknown lang=en app=- chars=20$/);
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

test('native recording is only used on the iOS app', async () => {
  const { shouldUseNativeRecorder, MAX_RECORDING_MS } = await import('../src/recorder.js');
  assert.equal(shouldUseNativeRecorder('ios', true), true);
  assert.equal(shouldUseNativeRecorder('android', true), false);
  assert.equal(shouldUseNativeRecorder('ios', false), false);
  assert.equal(shouldUseNativeRecorder('web', false), false);
  assert.equal(MAX_RECORDING_MS, 180_000);
});

test('recorder starts as one blob (no timeslice) and keeps every non-empty chunk, including the last one', async () => {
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
  const { startRecording, stopRecording } = await import('../src/recorder.js');
  await startRecording();
  assert.deepEqual(started, [undefined]);
  FakeRecorder.last.ondataavailable({ data: new Blob([new Uint8Array(500)]) });
  const blob = await stopRecording();
  assert.equal(blob.size, 1200);
  assert.equal(blob.type, 'audio/mp4');
  assert.equal(stopped.length, 1, 'mic tracks stop only after the recorder has stopped');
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
    'you',
    'You.',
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

test('a thrown primary falls through to whisper-1 instead of failing', async () => {
  const seen = [];
  const client = {
    seen,
    audio: {
      transcriptions: {
        create: async (params) => {
          seen.push(params);
          if (params.model === 'gpt-transcribe') throw new Error('invalid file');
          return { text: 'she threw her shoes' };
        },
      },
    },
  };
  const logs = [];
  const r = await transcribeWithFallback({ client, file, language: 'en', env: {}, log: (l) => logs.push(l) });
  assert.equal(r.text, 'she threw her shoes');
  assert.equal(r.model, 'whisper-1');
  assert.equal(seen.length, 2);
  assert.match(logs[0], /primary=gpt-transcribe failed \(invalid file\)/);
  assert.match(logs[0], /bytes=4000/);
  assert.match(logs[0], /durationMs=unknown/);
});

test('a thrown primary and a thrown fallback still reject', async () => {
  const client = {
    audio: {
      transcriptions: {
        create: async () => { throw new Error('invalid file'); },
      },
    },
  };
  await assert.rejects(
    () => transcribeWithFallback({ client, file, language: 'en', env: {}, log: () => {} }),
    /invalid file/,
  );
});

test('a thrown primary with the fallback off still rejects', async () => {
  let calls = 0;
  const client = {
    audio: {
      transcriptions: {
        create: async () => { calls += 1; throw new Error('invalid file'); },
      },
    },
  };
  await assert.rejects(
    () => transcribeWithFallback({
      client, file, language: 'en', env: { OPENAI_TRANSCRIBE_FALLBACK_MODEL: 'off' }, log: () => {},
    }),
    /invalid file/,
  );
  assert.equal(calls, 1);
});

test('whisper returning you is kept (not a silence filter)', async () => {
  const r = await transcribeWithFallback({
    client: mockClient(['', 'you']), file, language: 'en', env: {}, log: () => {},
  });
  assert.equal(r.text, 'you');
  assert.equal(r.model, 'whisper-1');
});

function box(type, payload) {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(payload, 8);
  return out;
}

test('audio duration is read from an m4a mvhd atom and a wav header', () => {
  const mvhd = new Uint8Array(100);
  const mvhdView = new DataView(mvhd.buffer);
  mvhdView.setUint32(12, 44100);
  mvhdView.setUint32(16, 88200);
  const mp4 = box('moov', box('mvhd', mvhd));
  assert.equal(audioDurationMs(mp4), 2000);

  const wav = new Uint8Array(44);
  const wavView = new DataView(wav.buffer);
  wav.set([0x52, 0x49, 0x46, 0x46], 0);
  wav.set([0x57, 0x41, 0x56, 0x45], 8);
  wav.set([0x66, 0x6d, 0x74, 0x20], 12);
  wavView.setUint32(16, 16, true);
  wavView.setUint16(20, 1, true);
  wavView.setUint16(22, 1, true);
  wavView.setUint32(24, 16000, true);
  wavView.setUint32(28, 32000, true);
  wavView.setUint16(32, 2, true);
  wavView.setUint16(34, 16, true);
  wav.set([0x64, 0x61, 0x74, 0x61], 36);
  wavView.setUint32(40, 32000, true);
  assert.equal(audioDurationMs(wav), 1000);

  assert.equal(audioDurationMs(new Uint8Array(4000)), null);
  assert.equal(audioDurationMs(new Uint8Array(0)), null);
});

function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function timescaleBody(timescale, duration) {
  const body = new Uint8Array(32);
  const view = new DataView(body.buffer);
  view.setUint32(12, timescale);
  view.setUint32(16, duration);
  return body;
}

test('a zero mvhd duration is unknown, and mehd or trun supplies the real length', () => {
  const emptyMovie = box('moov', box('mvhd', timescaleBody(1000, 0)));
  assert.equal(audioDurationMs(emptyMovie), null);

  const mehd = new Uint8Array(8);
  new DataView(mehd.buffer).setUint32(4, 2500);
  const withMehd = box('moov', concatBytes(
    box('mvhd', timescaleBody(1000, 0)),
    box('mvex', box('mehd', mehd)),
  ));
  assert.equal(audioDurationMs(withMehd), 2500);

  const tfhd = new Uint8Array(12);
  const tfhdView = new DataView(tfhd.buffer);
  tfhdView.setUint32(0, 0x000008);
  tfhdView.setUint32(4, 1);
  tfhdView.setUint32(8, 100);
  const trun = new Uint8Array(8);
  new DataView(trun.buffer).setUint32(4, 10);
  const fragmented = concatBytes(
    box('moov', box('mvhd', timescaleBody(1000, 0))),
    box('moof', box('traf', concatBytes(box('tfhd', tfhd), box('trun', trun)))),
  );
  assert.equal(audioDurationMs(fragmented), 1000);
});

test('the app version header is logged and the preflight allows it', async () => {
  assert.equal(normalizeAppVersion('1.0.19 (16)'), '1.0.19 (16)');
  assert.equal(normalizeAppVersion('1.0.19 (16)\n'), '');
  assert.equal(normalizeAppVersion('a b uid=evil'), '');
  assert.equal(normalizeAppVersion(''), '');
  const logs = [];
  await transcribeWithFallback({
    client: mockClient(['hello']), file, language: 'en', appVersion: '1.0.19 (16)', log: (l) => logs.push(l),
  });
  assert.match(logs[0], /app=1\.0\.19 \(16\)/);
  assert.match(logs[0], /bytes=4000/);

  const res = await transcribeHandler(new Request('https://example.test/api/transcribe', { method: 'OPTIONS' }));
  assert.equal(res.status, 204);
  assert.match(res.headers.get('access-control-allow-headers'), /X-App-Version/);
});
