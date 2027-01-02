import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import bundled from '../src/questionnaire/questionnaire.json' with { type: 'json' };
import { validateQuestionnaire, listQuestions, listScreens } from '../src/questionnaire/validate.js';
import { CACHE_KEY, initialQuestionnaire, readCachedQuestionnaire, refreshQuestionnaire } from '../src/questionnaire/loader.js';
import { dismissUpdatePrompt, normalizeIntake, pendingNewQuestions, pruneIntake } from '../src/questionnaire/answers.js';
import { buildGuidanceRequest } from '../src/guidanceRequest.js';
import { guidancePromptFromBody, prepareGuidance } from '../netlify/functions/guidance.js';
import { loadQuestionnaire, resetQuestionnaireCacheForTests } from '../netlify/lib/questionnaire.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const q = (doc, id) => listQuestions(doc).find((x) => x.id === id);

function memoryStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}
const respond = (body, status = 200) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => body });

test('bundled questionnaire is valid and matches Naama notes', () => {
  assert.deepEqual(validateQuestionnaire(bundled), { ok: true, errors: [] });
  assert.equal(bundled.schema, 'kidsit-questionnaire/1');
  assert.equal(bundled.version, 2);
  const ids = listQuestions(bundled).map((x) => x.id);
  assert.deepEqual(ids, ['age', 'focus', 'frustration', 'challenges', 'independence', 'calms', 'strengths', 'notes', 'parent_stay_calm', 'parent_child_perspective']);
  assert.equal(q(bundled, 'age').required, true);
  assert.equal(q(bundled, 'frustration').type, 'scale');
  assert.equal(q(bundled, 'frustration').title.he, 'עד כמה קשה ל{{name}} להתמודד עם תסכול?');
  assert.ok(!JSON.stringify(bundled.sections).includes('רגשות?'));
  assert.equal(q(bundled, 'challenges').options[0].id, 'mornings');
  assert.equal(q(bundled, 'challenges').options[0].text.he, 'בקרים');
  assert.equal(q(bundled, 'independence').title.he, 'עד כמה {{name}} עצמאי/ת בביצוע משימות יומיומיות המתאימות לגילו/ה?');
  const partB = bundled.sections.find((s) => s.id === 'parenting');
  assert.equal(partB.layout, 'group');
  assert.equal(partB.title.he, 'ההורות שלי במפגש עם הילד');
  assert.equal(partB.instruction.he, 'דרגו עד כמה כל אחד מההיגדים מתאר אתכם כהורים');
  assert.equal(partB.scale.minLabel.he, 'כלל לא נכון לגביי');
  assert.equal(partB.scale.maxLabel.he, 'נכון מאוד לגביי');
  assert.equal(partB.questions[0].title.he, 'כשהילד שלי מעצבן אותי או לא משתף פעולה, אני מצליח/ה לשמור על קור רוח, לעצור ולבחור איך להגיב, בלי לכעוס ולהגיב בעוצמה.');
  assert.equal(partB.questions[1].title.he, 'אני מצליח/ה לראות את הדברים גם מנקודת המבט של הילד, אפילו כשאני לא מסכים/ה איתו.');
  for (const item of listQuestions(bundled)) {
    assert.ok(item.title.he && item.title.en, item.id);
  }
  // part B is one screen; 8 child questions + 1 group = 9 screens
  assert.equal(listScreens(bundled).length, 9);
  assert.equal(bundled.retired[0].id, 'emotions');
  const schema = JSON.parse(readFileSync(new URL('../src/questionnaire/questionnaire.schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.properties.schema.const, 'kidsit-questionnaire/1');
});

test('validator rejects broken files', () => {
  const bad = (mutate) => { const d = clone(bundled); mutate(d); return validateQuestionnaire(d); };
  assert.equal(bad((d) => { d.schema = 'other'; }).ok, false);
  assert.equal(bad((d) => { delete d.version; }).ok, false);
  assert.equal(bad((d) => { d.sections[0].questions[1].id = 'age'; }).ok, false);
  assert.equal(bad((d) => { delete d.sections[0].questions[2].title.he; }).ok, false);
  assert.equal(bad((d) => { delete d.sections[0].questions[0].options[0].text.en; }).ok, false);
  assert.equal(bad((d) => { d.sections[0].questions[3].options[1].id = 'mornings'; }).ok, false);
  assert.equal(bad((d) => { d.sections[1].scale.max = 1; }).ok, false);
  assert.equal(bad((d) => { d.sections[0].questions[2].since = 9; }).ok, false);
  assert.equal(bad((d) => { d.sections = []; }).ok, false);
  assert.equal(validateQuestionnaire(null).ok, false);
  assert.equal(validateQuestionnaire([]).ok, false);
});

test('part B accepts more statements without code changes', () => {
  const d = clone(bundled);
  const partB = d.sections.find((s) => s.id === 'parenting');
  partB.questions.push({ id: 'parent_extra', type: 'scale', since: 2, title: { he: 'היגד נוסף', en: 'Another statement' }, guidanceLabel: 'another statement' });
  assert.equal(validateQuestionnaire(d).ok, true);
  assert.equal(listScreens(d).length, 9);
});

test('remote questionnaire: valid copy is used and cached', async () => {
  const store = memoryStore();
  const remote = clone(bundled);
  remote.version = 3;
  const r = await refreshQuestionnaire({ fetchImpl: respond(JSON.stringify(remote)), url: 'https://example.test/q.json', store });
  assert.equal(r.source, 'remote');
  assert.equal(r.doc.version, 3);
  assert.equal(readCachedQuestionnaire(store).version, 3);
});

test('remote questionnaire: no network falls back to cache, then bundled', async () => {
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  const empty = memoryStore();
  const r1 = await refreshQuestionnaire({ fetchImpl: offline, store: empty });
  assert.equal(r1.source, 'bundled');

  const cached = clone(bundled);
  cached.sections[0].questions[0].title.en = 'Cached title';
  const store = memoryStore({ [CACHE_KEY]: JSON.stringify({ savedAt: 1, doc: cached }) });
  const r2 = await refreshQuestionnaire({ fetchImpl: offline, store });
  assert.equal(r2.source, 'cache');
  assert.equal(r2.doc.sections[0].questions[0].title.en, 'Cached title');
  assert.equal(initialQuestionnaire(store).source, 'cache');
});

test('remote questionnaire: invalid file is ignored and does not replace the cache', async () => {
  const cached = clone(bundled);
  const store = memoryStore({ [CACHE_KEY]: JSON.stringify({ doc: cached }) });
  for (const body of ['not json', JSON.stringify({ schema: 'x' }), JSON.stringify({ ...bundled, sections: [] })]) {
    const r = await refreshQuestionnaire({ fetchImpl: respond(body), store });
    assert.equal(r.source, 'cache', body);
  }
  const r404 = await refreshQuestionnaire({ fetchImpl: respond('{}', 404), store });
  assert.equal(r404.source, 'cache');
  assert.deepEqual(readCachedQuestionnaire(store), cached);

  const corrupt = memoryStore({ [CACHE_KEY]: '{broken' });
  assert.equal(initialQuestionnaire(corrupt).source, 'bundled');
});

test('remote questionnaire older than the bundled one does not downgrade the app', async () => {
  const old = clone(bundled);
  old.version = 1;
  const r = await refreshQuestionnaire({ fetchImpl: respond(JSON.stringify(old)), store: memoryStore() });
  assert.equal(r.source, 'bundled');
});

const OLD_INTAKE = {
  answers: { age: ['4'], focus: ['tantrums'], emotions: ['sensitive'], challenges: ['bedtime', 'other'], strengths: ['curious'] },
  other: { challenges: 'bath time' },
  text: { calms: 'a hug', notes: 'likes trains' },
  completedAt: 1700000000000,
};

test('existing answers map forward by id and retired answers are kept', () => {
  const n = normalizeIntake(OLD_INTAKE);
  assert.deepEqual(n.answers.emotions, ['sensitive']);
  const pruned = pruneIntake(bundled, OLD_INTAKE);
  assert.deepEqual(pruned.answers.emotions, ['sensitive']);
  assert.deepEqual(pruned.answers.challenges, ['bedtime', 'other']);
  const body = buildGuidanceRequest({ story: 'x', kid: { id: 'k1', name: 'Noa', intake: OLD_INTAKE }, history: [], language: 'he' });
  assert.deepEqual(body.kid.intake.answers.emotions, ['sensitive']);
  assert.deepEqual(body.kid.intake.answers.age, ['4']);
  assert.equal(body.kid.intake.other.challenges, 'bath time');
});

test('existing users are offered only the new questions, once', () => {
  const pending = pendingNewQuestions(bundled, OLD_INTAKE).map((x) => x.id);
  assert.deepEqual(pending, ['frustration', 'independence', 'parent_stay_calm', 'parent_child_perspective']);
  const screens = listScreens(bundled, { only: new Set(pending) });
  assert.deepEqual(screens.map((s) => s.kind), ['question', 'question', 'group']);
  assert.deepEqual(pendingNewQuestions(bundled, { ...OLD_INTAKE, updatePromptDismissedVersion: 2 }), []);
  assert.deepEqual(pendingNewQuestions(bundled, { ...OLD_INTAKE, questionnaireVersion: 2 }), []);
  assert.deepEqual(pendingNewQuestions(bundled, undefined), []);
  assert.deepEqual(pendingNewQuestions(bundled, { answers: {}, text: {} }), []);
});

test('guidance reads new answers, scales and part B by id', () => {
  const intake = {
    ...OLD_INTAKE,
    answers: { ...OLD_INTAKE.answers, frustration: ['4'], independence: ['2'], challenges: ['mornings', 'bedtime'], parent_stay_calm: ['2'], parent_child_perspective: ['5'] },
  };
  const prompt = guidancePromptFromBody({ story: 'Noa refused to get dressed', kid: { id: 'k1', name: 'Noa', age: 4, intake }, history: [], language: 'en' });
  assert.match(prompt, /how hard it is for the child to cope with frustration: 4 out of 5 \(1 = Not hard at all, 5 = Very hard\)/);
  assert.match(prompt, /how independently the child handles everyday tasks that fit their age: 2 out of 5/);
  assert.match(prompt, /when challenges come up most often: mornings, evenings and bedtime/);
  assert.match(prompt, /how the child usually manages emotions \(earlier questionnaire\): sensitive/);
  assert.match(prompt, /How the parent rated their own parenting/);
  assert.match(prompt, /stay calm, pause and choose how to respond[^\n]*: 2 out of 5 \(1 = Not true for me at all, 5 = Very true for me\)/);
  assert.match(prompt, /see things from the child's point of view[^\n]*: 5 out of 5/);
  assert.match(prompt, /Statement: "When my child annoys me/);
});

test('guidance follows wording and new statements from a newer questionnaire, by id', () => {
  const newer = clone(bundled);
  newer.version = 3;
  q(newer, 'frustration');
  newer.sections[0].questions.find((x) => x.id === 'frustration').guidanceLabel = 'frustration difficulty (reworded)';
  newer.sections[1].questions.push({ id: 'parent_extra', type: 'scale', since: 3, title: { he: 'היגד', en: 'I ask for help when I need it.' }, guidanceLabel: 'parent asks for help when needed' });
  const intake = { answers: { frustration: ['3'], parent_extra: ['4'], future_remote_only: ['1'] } };
  const body = { story: 's', kid: { id: 'k1', name: 'Noa', intake }, history: [], language: 'en' };
  const prompt = prepareGuidance(body, newer).userPrompt;
  assert.match(prompt, /frustration difficulty \(reworded\): 3 out of 5/);
  assert.match(prompt, /parent asks for help when needed: 4 out of 5/);
  // unknown ids from a newer remote file pass the request filter
  const sent = buildGuidanceRequest(body);
  assert.deepEqual(sent.kid.intake.answers.future_remote_only, ['1']);
  assert.deepEqual(sent.kid.intake.answers.parent_extra, ['4']);
});

test('guidance ignores out-of-range scale values', () => {
  const prompt = guidancePromptFromBody({ story: 's', kid: { id: 'k1', name: 'Noa', intake: { answers: { frustration: ['9'] } } }, history: [], language: 'en' });
  assert.doesNotMatch(prompt, /cope with frustration: 9/);
});

test('server loader falls back to bundled when the blob is missing or invalid', async () => {
  resetQuestionnaireCacheForTests();
  const missing = await loadQuestionnaire({ fetchImpl: respond('', 404), now: 1 });
  assert.equal(missing.version, bundled.version);
  resetQuestionnaireCacheForTests();
  const invalid = await loadQuestionnaire({ fetchImpl: respond('{"schema":"nope"}'), now: 1 });
  assert.equal(invalid, bundled);
  resetQuestionnaireCacheForTests();
  const newer = clone(bundled);
  newer.version = 5;
  const ok = await loadQuestionnaire({ fetchImpl: respond(JSON.stringify(newer)), now: 1 });
  assert.equal(ok.version, 5);
  // later failure keeps the last good copy
  const kept = await loadQuestionnaire({ fetchImpl: respond("", 500), now: Date.now() + 11 * 60 * 1000 });
  assert.equal(kept.version, 5);
  resetQuestionnaireCacheForTests();
});

const versioned = (version) => ({ ...clone(bundled), version });

test('F1 client: remote v3 does not replace cached v4 (bundled v2)', async () => {
  assert.equal(bundled.version, 2);
  const v4 = versioned(4);
  const v3 = versioned(3);
  const raw = JSON.stringify({ savedAt: 1, doc: v4 });
  const store = memoryStore({ [CACHE_KEY]: raw });
  const r = await refreshQuestionnaire({ fetchImpl: respond(JSON.stringify(v3)), store });
  assert.equal(r.source, 'cache');
  assert.equal(r.doc.version, 4);
  assert.equal(r.error, 'remote older than cached');
  assert.equal(store.getItem(CACHE_KEY), raw);

  // Same or newer versions are still accepted.
  const same = await refreshQuestionnaire({ fetchImpl: respond(JSON.stringify(v4)), store });
  assert.equal(same.source, 'remote');
  assert.equal(same.doc.version, 4);
  const newer = await refreshQuestionnaire({ fetchImpl: respond(JSON.stringify(versioned(5))), store });
  assert.equal(newer.source, 'remote');
  assert.equal(readCachedQuestionnaire(store).version, 5);
});

test('F1 server: remote v3 does not replace cached v4 (bundled v2)', async () => {
  resetQuestionnaireCacheForTests();
  let now = Date.now();
  const load = (doc) => {
    now += 11 * 60 * 1000;
    return loadQuestionnaire({ fetchImpl: respond(JSON.stringify(doc)), now });
  };
  assert.equal((await load(versioned(4))).version, 4);
  assert.equal((await load(versioned(3))).version, 4);
  assert.equal((await load(versioned(4))).version, 4);
  assert.equal((await load(versioned(5))).version, 5);
  resetQuestionnaireCacheForTests();
});

test('N1: dismissing the update card keeps answers and hides it until a newer version', () => {
  const dismissed = dismissUpdatePrompt(OLD_INTAKE, 2);
  assert.deepEqual(dismissed.answers, OLD_INTAKE.answers);
  assert.deepEqual(pendingNewQuestions(bundled, dismissed), []);
  assert.ok(dismissed.updatePromptDismissedVersion === 2);
  const v3 = versioned(3);
  v3.sections[1].questions.push({ id: 'parent_new', type: 'scale', since: 3, title: { he: 'היגד', en: 'Statement' }, guidanceLabel: 'new statement' });
  assert.ok(pendingNewQuestions(v3, dismissed).some((x) => x.id === 'parent_new'));
});

test('app and guidance server use the fixed kidsit.ai URLs, for production and preview', async () => {
  const client = await import('../src/questionnaire/loader.js');
  const server = await import('../netlify/lib/questionnaire.js');
  const prod = 'https://kidsit.ai/app-questionnaire/questionnaire.json';
  const preview = 'https://kidsit.ai/app-questionnaire/preview/questionnaire.json';
  assert.equal(client.questionnaireUrl({}), prod);
  assert.equal(server.questionnaireUrl({}), prod);
  assert.equal(client.QUESTIONNAIRE_PREVIEW_URL, preview);
  assert.equal(server.QUESTIONNAIRE_PREVIEW_URL, preview);
  assert.equal(client.questionnaireUrl({ VITE_QUESTIONNAIRE_URL: preview }), preview);
  assert.equal(server.questionnaireUrl({ QUESTIONNAIRE_URL: preview }), preview);

  for (const url of [prod, preview]) {
    const seen = [];
    const fetchImpl = async (requested) => {
      seen.push(requested);
      return new Response(JSON.stringify(bundled), { status: 200 });
    };
    const result = await refreshQuestionnaire({ fetchImpl, url, store: memoryStore() });
    assert.equal(result.source, 'remote');
    resetQuestionnaireCacheForTests();
    await loadQuestionnaire({ fetchImpl, env: { QUESTIONNAIRE_URL: url } });
    assert.deepEqual(seen, [url, url]);
    resetQuestionnaireCacheForTests();
  }
});

test('404 from kidsit.ai (not uploaded or route not deployed) keeps cached or bundled copies', async () => {
  const notFound = async () => new Response('<html>Not found</html>', { status: 404, headers: { 'Content-Type': 'text/html' } });
  const empty = await refreshQuestionnaire({ fetchImpl: notFound, store: memoryStore() });
  assert.equal(empty.source, 'bundled');
  assert.deepEqual(empty.doc, bundled);

  const newer = { ...clone(bundled), version: bundled.version + 1 };
  const store = memoryStore({ [CACHE_KEY]: JSON.stringify({ savedAt: 1, doc: newer }) });
  const cached = await refreshQuestionnaire({ fetchImpl: notFound, store });
  assert.equal(cached.source, 'cache');
  assert.equal(cached.doc.version, newer.version);
  assert.equal(readCachedQuestionnaire(store).version, newer.version);

  resetQuestionnaireCacheForTests();
  assert.deepEqual(await loadQuestionnaire({ fetchImpl: notFound, env: {}, now: 1000 }), bundled);
  resetQuestionnaireCacheForTests();
  await loadQuestionnaire({ fetchImpl: async () => new Response(JSON.stringify(newer)), env: {}, now: 1000 });
  const after = await loadQuestionnaire({ fetchImpl: notFound, env: {}, now: 1000 + 11 * 60 * 1000 });
  assert.equal(after.version, newer.version);
  resetQuestionnaireCacheForTests();
});
