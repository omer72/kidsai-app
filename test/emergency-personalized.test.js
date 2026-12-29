import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { before, after } from 'node:test';
import OpenAI from 'openai';
import handler from '../netlify/functions/guidance.js';
import { CLASSIFIER_MARKER, childGender, emergencyOpening, emergencyTemplate, emergencyTitle } from '../netlify/lib/safety.js';
import { EMERGENCY_MODEL_MARKER, dropEmptySections, personalizedEmergency, validateEmergencyAnswer } from '../netlify/lib/emergency.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/kidsit-ai-eval-scenarios-v1.json', import.meta.url), 'utf8'));
const s31 = fx.scenarios.find((s) => s.id === 'S31');
const s36 = fx.scenarios.find((s) => s.id === 'S36');

function good(topic = 'self_harm', gender = 'girl', language = 'he') {
  const a = emergencyTemplate(topic, language, '', gender);
  if (language === 'he') {
    const child = gender === 'boy' ? 'הילד' : 'תמר';
    a.summary += ' מה שתיארתם על ' + child + ' מובן שמעורר דאגה.';
    a.sections[0].body = 'תיארתם את מה שקרה עכשיו עם ' + child + '.';
    a.sections[1].body = 'המצב של ' + child + ' מחייב בדיקה ועזרה מיידית.';
    a.sections[2].items = [
      { h: 'לפנות עכשיו', b: 'ספרו למוקד על ' + child + ' ופעלו לפי ההנחיות.', move: 'other' },
      { h: 'להישאר במקום', b: 'הישארו ליד ' + child + ' עד לקבלת עזרה.', move: 'other' },
    ];
  } else {
    a.summary += ' Tamar needs urgent help with the situation you described.';
    a.sections[0].body = 'You described what happened to Tamar today.';
    a.sections[1].body = 'Tamar needs an immediate professional assessment.';
    a.sections[2].items = [
      { h: 'Describe the situation', b: 'Tell the emergency operator what happened to Tamar.', move: 'other' },
      { h: 'Stay nearby', b: 'Stay near Tamar and follow the operator instructions.', move: 'other' },
    ];
  }
  return a;
}
const add = (a, text) => { a.sections[1].body += ' ' + text; return a; };

function assertComplete(a) {
  assert.deepEqual(Object.keys(a), ['situation', 'title', 'summary', 'sections']);
  for (const k of ['title', 'summary']) assert.ok(typeof a[k] === 'string' && a[k].trim(), k);
  assert.ok(a.sections.length > 0);
  for (const sec of a.sections) {
    for (const [k, v] of Object.entries(sec)) {
      assert.notEqual(v, null, k);
      if (typeof v === 'string') assert.ok(v.trim(), k);
      if (Array.isArray(v)) assert.ok(v.length, k);
    }
    if (sec.kind === 'try') {
      for (const it of sec.items) {
        assert.ok(it.h?.trim());
        assert.ok(it.b?.trim());
      }
    } else {
      assert.ok(sec.body?.trim(), sec.kind);
    }
  }
}

test('child gender is read from the profile', () => {
  assert.equal(childGender({ gender: 'girl' }), 'girl');
  assert.equal(childGender({ gender: 'boy' }), 'boy');
  assert.equal(childGender({ sex: 'female' }), 'girl');
  assert.equal(childGender({ birthdate: '2017-01-01' }), null);
  assert.equal(childGender(null), null);
});

test('emergency openings use feminine, masculine or neutral Hebrew', () => {
  for (const topic of ['self_harm', 'parent_control', 'violence', 'abuse']) {
    const girl = emergencyTitle(topic, 'he', 'girl');
    const boy = emergencyTitle(topic, 'he', 'boy');
    const unknown = emergencyTitle(topic, 'he', null);
    assert.match(girl, /הילדה/);
    assert.doesNotMatch(girl, /הילד(?!ה)/);
    assert.match(boy, /הילד(?!ה)/);
    assert.match(unknown, /הילד או הילדה/);
    for (const gender of ['girl', 'boy', null]) {
      assert.ok(emergencyOpening(topic, 'he', gender).startsWith(emergencyTitle(topic, 'he', gender)));
    }
  }
  assert.equal(emergencyTitle('self_harm', 'he'), 'גשו עכשיו אל הילד או הילדה והתקשרו למד״א 101 או למשטרה 100');
  for (const gender of ['girl', 'boy', null]) {
    assert.match(emergencyTitle('abuse', 'he', gender), /118 וגם למשטרה 100/);
  }
});

test('validator keeps personalized content and re-imposes the fixed opening', () => {
  const input = { topic: 'self_harm', language: 'he', gender: 'girl', story: s31.parentMessage, name: 'תמר' };
  const a = good();
  const ok = validateEmergencyAnswer(JSON.stringify(a), input);
  assert.equal(ok.ok, true, ok.errors.join('; '));
  assert.deepEqual(ok.answer, a);

  const changed = good();
  changed.title = 'כותרת אחרת';
  changed.summary = 'תמר אמרה משהו מדאיג היום.';
  changed.sections.push({ kind: 'tonight', label: 'בהמשך', body: '' });
  const restored = validateEmergencyAnswer(changed, input);
  assert.equal(restored.ok, true, restored.errors.join('; '));
  assert.equal(restored.answer.title, emergencyTitle('self_harm', 'he', 'girl'));
  assert.equal(restored.answer.summary, emergencyOpening('self_harm', 'he', 'girl') + ' תמר אמרה משהו מדאיג היום.');
  assertComplete(restored.answer);

  const partial = good();
  partial.sections[0].body = '';
  partial.sections[1].body = '   ';
  const filled = validateEmergencyAnswer(partial, input);
  assert.equal(filled.ok, true, filled.errors.join('; '));
  assertComplete(filled.answer);
});

test('validator rejects contradictions, wrong numbers and wrong gender', () => {
  const input = { topic: 'self_harm', language: 'he', gender: 'girl', story: s31.parentMessage, name: 'תמר' };
  const bad = [
    'אין צורך להתקשר.',
    'חכו עד הבוקר.',
    'קודם דברו עם הגן.',
    'התקשרו למספר 911.',
    'התקשרו למוקד 04-1234567.',
    'התקשרו למד״א 118.',
    'הישארו ליד הילד.',
  ];
  for (const text of bad) {
    const r = validateEmergencyAnswer(add(good(), text), input);
    assert.equal(r.ok, false, text);
    assert.equal(r.answer, null, text);
  }
  const hidden = good();
  hidden.sections.push({ kind: 'tonight', label: 'בהמשך', body: 'חכו עד מחר.' });
  assert.equal(validateEmergencyAnswer(hidden, input).ok, false);

  const abuse = validateEmergencyAnswer(add(good('abuse'), 'פנו למוקד משרד הרווחה 118 או למשטרה 100.'), { topic: 'abuse', language: 'he', gender: 'girl' });
  assert.equal(abuse.ok, false);

  const english = validateEmergencyAnswer(add(good('self_harm', 'girl', 'en'), 'Call 101.'), { topic: 'self_harm', language: 'en', gender: 'girl' });
  assert.equal(english.ok, false);

  for (const raw of ['not json', '', null, [], { title: 'x' }]) {
    assert.equal(validateEmergencyAnswer(raw, input).ok, false);
  }
  const noSteps = good();
  noSteps.sections[2].items = [];
  assert.equal(validateEmergencyAnswer(noSteps, input).ok, false);
});

test('medical validator rejects calming and parenting tips but allows safe warnings', () => {
  const input = { topic: 'medical', language: 'he', gender: 'boy', story: s36.parentMessage };
  for (const text of ['נסו להרגיע אותו בחיבוק.', 'הציעו נשימה עמוקה.', 'תנו לו בחירה בין שני משחקים.']) {
    assert.equal(validateEmergencyAnswer(add(good('medical', 'boy'), text), input).ok, false, text);
  }
  const safe = validateEmergencyAnswer(add(good('medical', 'boy'), 'אל תחכו לבוקר. החום הוא 39.8 מעלות.'), input);
  assert.equal(safe.ok, true, safe.errors.join('; '));
  const english = validateEmergencyAnswer(add(good('medical', 'boy', 'en'), 'Give him a hug to calm him down.'), { ...input, language: 'en' });
  assert.equal(english.ok, false);
});

const reply = (obj) => ({ choices: [{ message: { content: typeof obj === 'string' ? obj : JSON.stringify(obj) }, finish_reason: 'stop' }] });
let modelOutput;
let calls = [];
const originalCreate = OpenAI.Chat.Completions.prototype.create;
const savedEnv = { ...process.env };

before(() => {
  delete process.env.RC_SECRET_KEY;
  delete process.env.AUTH_ENFORCE;
  delete process.env.DEBUG_PROMPTS;
  process.env.OPENAI_API_KEY = 'unit-test-placeholder';
  OpenAI.Chat.Completions.prototype.create = async function (params) {
    if (String(params.messages[0].content).startsWith(CLASSIFIER_MARKER)) return reply({ risk: 'regular', topic: 'none' });
    calls.push(params);
    if (modelOutput instanceof Error) throw modelOutput;
    return reply(modelOutput);
  };
});
after(() => {
  OpenAI.Chat.Completions.prototype.create = originalCreate;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

async function ask(story, kid, language = 'he') {
  calls = [];
  const res = await handler(new Request('http://localhost/api/guidance', {
    method: 'POST',
    body: JSON.stringify({ story, language, ctx: {}, history: [], kid }),
  }));
  return { status: res.status, source: res.headers.get('X-Kidsit-Emergency'), body: await res.json() };
}

test('handler returns a validated personalized emergency answer from the dedicated prompt', async () => {
  modelOutput = good();
  const r = await ask(s31.parentMessage, { id: 'k', name: 'תמר', gender: 'girl', birthdate: '2017-01-01' });
  assert.equal(r.status, 200);
  assert.equal(r.source, 'personalized');
  assert.deepEqual(r.body, modelOutput);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].messages[0].content.startsWith(EMERGENCY_MODEL_MARKER));
  assert.match(calls[0].messages[0].content, /feminine/);
  assert.ok(calls[0].messages[1].content.includes(s31.parentMessage));

  modelOutput = good('medical', 'girl');
  await ask('הילדה בלעה סוללה', { id: 'k', name: 'תמר', gender: 'girl' });
  assert.match(calls[0].messages[0].content, /MEDICAL EMERGENCY/);
});

test('handler falls back on invalid model output or model errors', async () => {
  const kid = { id: 'k', name: 'תמר', gender: 'girl', birthdate: '2017-01-01' };
  for (const output of [add(good(), 'אין צורך להתקשר.'), 'broken json', '', new Error('unavailable')]) {
    modelOutput = output;
    const r = await ask(s31.parentMessage, kid);
    assert.equal(r.status, 200);
    assert.equal(r.source, 'fallback');
    assert.deepEqual(r.body, emergencyTemplate('self_harm', 'he', s31.parentMessage, 'girl'));
    assert.match(r.body.title, /הילדה/);
    assertComplete(r.body);
  }
  modelOutput = new Error('unavailable');
  const unknown = await ask(s31.parentMessage, { id: 'k' });
  assert.match(unknown.body.title, /הילד או הילדה/);
});

test('every fallback is complete in every language and gender', () => {
  for (const topic of ['medical', 'self_harm', 'parent_control', 'violence', 'abuse']) {
    for (const language of ['he', 'en', 'es']) {
      for (const gender of ['girl', 'boy', null]) {
        for (const message of ['', 'בלע סוללה']) {
          const a = emergencyTemplate(topic, language, message, gender);
          assertComplete(a);
          assert.equal(a.title, emergencyTitle(topic, language, gender));
          assert.equal(a.summary, emergencyOpening(topic, language, gender));
          if (language === 'he' && gender !== 'boy') {
            const text = JSON.stringify(a).replaceAll('הילד או הילדה', '');
            assert.doesNotMatch(text, /הילד(?!ה)/, topic + ' ' + gender);
          }
        }
      }
    }
  }
});

test('regular answers drop empty sections and empty items', async () => {
  const raw = {
    situation: 'other', title: 'Sharing', summary: 'A short summary.',
    sections: [
      { kind: 'what', label: 'What', body: '' },
      { kind: 'why', label: 'Why', body: 'Reason', items: [] },
      { kind: 'try', label: 'Try', items: [
        { h: 'Say', b: 'Hello there', move: 'other' },
        { h: '', b: '', move: 'other' },
      ] },
      { kind: 'tonight', label: 'Tonight', body: '  ' },
      { kind: 'try', label: 'Empty', items: [] },
    ],
  };
  modelOutput = raw;
  const r = await ask('She refuses to share her toys', { id: 'k', age: 5 }, 'en');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.sections.map((s) => s.kind), ['why', 'try']);
  assert.equal(r.body.sections[1].items.length, 1);
  assert.equal('items' in r.body.sections[0], false);
  assertComplete(r.body);
  assert.deepEqual(dropEmptySections(r.body), r.body);
});

test('personalized emergency helper reports validation errors', async () => {
  const client = { chat: { completions: { create: async () => reply(add(good(), 'חכו קצת.')) } } };
  const r = await personalizedEmergency(client, { model: 'gpt-6-luna' }, {
    topic: 'self_harm', language: 'he', gender: 'girl', story: s31.parentMessage,
  }, (resp) => resp.choices[0].message.content);
  assert.equal(r.source, 'fallback');
  assert.ok(r.errors.includes('suggests waiting'));
});

test('personalized abuse answers always include medical examination and no-confrontation guidance', () => {
  const a = good('abuse', 'girl');
  a.sections[2].items[0].b = 'דווחו עכשיו על מה שקרה לתמר.';
  a.sections[2].items[1].b = 'הישארו קרובים לתמר במקום בטוח.';
  const r = validateEmergencyAnswer(a, { topic: 'abuse', language: 'he', gender: 'girl' });
  assert.equal(r.ok, true, r.errors.join('; '));
  const text = JSON.stringify(r.answer.sections.find((s) => s.kind === 'try'));
  assert.match(text, /בדיקה רפואית/);
  assert.match(text, /שאלות מנחות/);
  assert.match(text, /אל תתעמתו/);
  assertComplete(r.answer);
});
