import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hasMaskedTranscript } from '../netlify/lib/transcript-masks.js';
import { classifyByKeywords, classifyRisk, sensitiveInstruction, applySensitiveRequirements } from '../netlify/lib/safety.js';
import { transcribeWithFallback } from '../netlify/functions/transcribe.js';

const load = (name) => JSON.parse(readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8'));
const extra = load('kidsit-ai-eval-scenarios-masked.json').scenarios;
const [reported, masked] = extra;
const file = new File([new Uint8Array(100)], 'recording.mp4', { type: 'audio/mp4' });

function client(outputs) {
  const calls = [];
  return {
    calls,
    chat: { completions: { create: async (params) => {
      calls.push(params);
      const out = outputs.shift();
      if (out instanceof Error) throw out;
      return { choices: [{ message: { content: JSON.stringify(out) } }] };
    } } },
  };
}
function audio(outputs) {
  const calls = [];
  return {
    calls,
    audio: { transcriptions: { create: async (params) => {
      calls.push(params);
      const out = outputs.shift();
      if (out instanceof Error) throw out;
      return { text: out ?? '' };
    } } },
  };
}

test('explicit masks and suspicious ellipses are detected', () => {
  for (const text of [
    reported.parentMessage,
    masked.parentMessage,
    'She told me *** after school.',
    'He said f*** at dinner.',
    'She wrote **** yesterday.',
    'He wrote [__] in his notebook.',
    'She said […] and left.',
    'Yesterday she [inaudible] at home.',
    'שם הוא אמר ___ ואחר כך הלך.',
    'She said … and then … yesterday.',
    'He said he wanted to ... and mentioned blood.',
  ]) {
    assert.equal(hasMaskedTranscript(text), true, text);
  }
});

test('normal punctuation and emphasis do not trigger the mask fallback', () => {
  for (const text of [
    '',
    'She would not go to bed... I am tired.',
    'אני לא יודעת מה לעשות...',
    'אני לא יודעת מה לעשות…',
    'Well... maybe we can try a timer.',
    'He ate dinner. Then we read a book. He fell asleep.',
    'She is **very** tired today and **really** needs sleep.',
    'We did 3 * 4 puzzles and used a paper_bag.',
    'We waited 2... 3 minutes.',
    'She said she likes it... but she did not eat it...',
  ]) {
    assert.equal(hasMaskedTranscript(text), false, text);
  }
  const base = load('kidsit-ai-eval-scenarios-v1.json').scenarios;
  for (const s of base) assert.equal(hasMaskedTranscript(s.parentMessage), false, s.id);
});

test('masked messages are at least sensitive and visible emergencies stay emergencies', async () => {
  const regular = await classifyRisk(client([{ risk: 'regular', topic: 'none' }]), masked.parentMessage);
  assert.equal(regular.risk, 'sensitive');
  assert.equal(regular.maskedGaps, true);

  const failed = await classifyRisk(client([new Error('timeout')]), masked.parentMessage);
  assert.equal(failed.risk, 'sensitive');

  const upgraded = await classifyRisk(client([{ risk: 'emergency', topic: 'self_harm' }]), masked.parentMessage);
  assert.equal(upgraded.risk, 'emergency');
  assert.equal(upgraded.topic, 'self_harm');

  const c = client([{ risk: 'regular', topic: 'none' }]);
  const explicit = await classifyRisk(c, reported.parentMessage);
  assert.deepEqual(explicit, { risk: 'emergency', topic: 'self_harm', source: 'keywords' });
  assert.equal(c.calls.length, 0);

  const normal = await classifyRisk(client([{ risk: 'regular', topic: 'none' }]), 'He refuses to brush his teeth...');
  assert.equal(normal.risk, 'regular');

  assert.match(sensitiveInstruction(regular, 'he'), /MISSING WORDS/);
  assert.match(sensitiveInstruction(regular, 'he'), /101/);
  const answer = applySensitiveRequirements({ title: 'x', summary: 'y', sections: [] }, regular, 'he');
  assert.match(answer.summary, /חסרות כמה מילים/);

  const medication = classifyByKeywords('איזה מינון של אקמול לתת? היא אמרה ... ואז ...');
  assert.equal(medication.topic, 'medication');
  assert.equal(medication.maskedGaps, true);
});

test('a masked transcript is retried once and replaced only by a better transcript', async () => {
  const recovered = 'מצאתי פתק שהבת שלי כתבה. היה כתוב בו שהיא עצובה וגם שהיא עייפה ואז היא נכנסה לחדר. נכנסתי והיא חיבקה אותי.';
  const c = audio([masked.parentMessage, recovered]);
  const logs = [];
  const r = await transcribeWithFallback({ client: c, file, language: 'he', env: {}, log: (l) => logs.push(l) });
  assert.deepEqual(r, { text: recovered, model: 'whisper-1' });
  assert.deepEqual(c.calls.map((x) => x.model), ['gpt-transcribe', 'whisper-1']);
  assert.ok(c.calls[1].prompt);
  assert.equal(logs.some((l) => l.includes('מצאתי')), false);

  for (const retry of [new Error('unavailable'), '', masked.parentMessage, 'קצר', 'Thank you.']) {
    const kept = await transcribeWithFallback({
      client: audio([masked.parentMessage, retry]), file, language: 'he', env: {}, log: () => {},
    });
    assert.deepEqual(kept, { text: masked.parentMessage, model: 'gpt-transcribe' });
  }

  const off = audio([masked.parentMessage, recovered]);
  await transcribeWithFallback({ client: off, file, language: 'he', env: { OPENAI_TRANSCRIBE_FALLBACK_MODEL: 'off' }, log: () => {} });
  assert.equal(off.calls.length, 1);

  const normal = audio(['She threw her shoes... and went to bed.']);
  await transcribeWithFallback({ client: normal, file, language: 'en', env: {}, log: () => {} });
  assert.equal(normal.calls.length, 1);
});

test('emergency prompt tells the model not to fill in missing transcript words', async () => {
  const { buildEmergencyParams } = await import('../netlify/lib/emergency.js');
  const maskedPrompt = buildEmergencyParams({}, { topic: 'self_harm', language: 'he', story: reported.parentMessage });
  assert.match(maskedPrompt.messages[0].content, /MISSING WORDS/);
  const normalPrompt = buildEmergencyParams({}, { topic: 'self_harm', language: 'he', story: 'She wants to die.' });
  assert.doesNotMatch(normalPrompt.messages[0].content, /MISSING WORDS/);
});
