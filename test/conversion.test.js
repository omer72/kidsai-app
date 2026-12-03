import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EMPTY_MOMENT_CONTEXT,
  SUGGESTED_QUESTIONS,
  claimUnscopedMoments,
  firstChildName,
  showFirstQuestionPrompts,
  freeReminderDue,
  trialOfferDue,
  trialOfferVisible,
} from '../src/conversion.js';

function locale(name) {
  return JSON.parse(readFileSync(new URL(`../src/i18n/${name}.json`, import.meta.url)));
}

function lookup(tree, key) {
  return key.split('.').reduce((node, part) => (node == null ? node : node[part]), tree);
}

test('a first child needs a name and nothing else', () => {
  assert.equal(firstChildName('  Noa  '), 'Noa');
  assert.equal(firstChildName('   '), null);
  assert.equal(firstChildName(null), null);
});

test('suggested questions are ready in English, Hebrew, and Spanish', () => {
  assert.equal(SUGGESTED_QUESTIONS.length, 4);
  assert.deepEqual(EMPTY_MOMENT_CONTEXT, { location: null, mood: null, involved: null, urgency: null });
  for (const lang of ['en', 'he', 'es']) {
    const tree = locale(lang);
    for (const question of SUGGESTED_QUESTIONS) {
      const label = lookup(tree, question.labelKey);
      const story = lookup(tree, question.storyKey);
      assert.equal(typeof label, 'string', `${lang} ${question.labelKey}`);
      assert.ok(label.trim().length > 0, `${lang} ${question.labelKey}`);
      assert.ok(story.trim().split(/\s+/).length >= 3, `${lang} ${question.storyKey}`);
    }
    assert.equal(typeof lookup(tree, 'firstQuestion.title'), 'string');
    assert.equal(typeof lookup(tree, 'flowA.context.skipDetails'), 'string');
  }
});

test('prompts show until this child has a moment', () => {
  assert.equal(showFirstQuestionPrompts({ history: [], kidId: null }), true);
  assert.equal(showFirstQuestionPrompts({ history: [{ kidId: 'a' }], kidId: null }), false);
  assert.equal(showFirstQuestionPrompts({ history: [], kidId: 'a' }), true);
  assert.equal(showFirstQuestionPrompts({ history: [{ kidId: 'b' }], kidId: 'a' }), true);
  assert.equal(showFirstQuestionPrompts({ history: [{ kidId: 'a' }], kidId: 'a' }), false);
  assert.equal(showFirstQuestionPrompts({}), true);
});

test('home content keeps the child picker ahead of the prompt', () => {
  const flow = readFileSync(new URL('../src/components/FlowA.jsx', import.meta.url), 'utf8');
  const idleStart = flow.indexOf("if (stage === 'idle' || stage === 'recording'");
  const recordedStart = flow.indexOf("if (stage === 'recorded') {\n    return (");
  const contextStart = flow.indexOf("if (stage === 'context') {\n    const steps");
  const idle = flow.slice(idleStart, recordedStart);
  const kid = idle.indexOf('kids.length > 0');
  const suggestions = idle.indexOf('data-suggested-questions');
  const header = idle.indexOf('{header}');
  const prompt = idle.indexOf('data-prompt-card');
  assert.ok(kid > 0 && kid < suggestions, 'child picker before suggestions');
  assert.ok(suggestions < header, 'suggestions before the digest and reminder');
  assert.ok(header < prompt, '① this moment is about before ② hold to speak');

  const recorded = flow.slice(recordedStart, contextStart);
  assert.ok(recorded.indexOf('{header}') < recorded.indexOf("t('flowA.yourStory')"), 'reminder and intake stay above the typed story');
  assert.ok(recorded.indexOf('data-story-actions') < recorded.indexOf("t('flowA.context.getGuidance')"));
  assert.ok(recorded.lastIndexOf('{header}') < recorded.indexOf("t('flowA.context.getGuidance')"));

  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const composeStart = app.indexOf('const composeHeader');
  const composeEnd = app.indexOf('content = (', composeStart);
  const compose = app.slice(composeStart, composeEnd);
  assert.ok(compose.indexOf('digest.enabled') < compose.indexOf('showFreeReminder'), 'digest banner before the free reminder');

  const keyboard = readFileSync(new URL('../src/keyboard.js', import.meta.url), 'utf8');
  assert.match(keyboard, /scroller\.getBoundingClientRect\(\)\.bottom/);
  assert.match(keyboard, /data-story-actions/);
});

test('the free-answer reminder is counted when the card renders', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../src/components/ConversionCards.jsx', import.meta.url), 'utf8');
  assert.equal(app.includes("markFunnel('free_reminder_shown')"), false);
  assert.match(card, /function FreeReminderCard[\s\S]*IntersectionObserver[\s\S]*markFunnel\('free_reminder_shown'\)/);
});

test('the free-answer reminder is only when one remains', () => {
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: 1, status: undefined }), true);
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: 2 }), false);
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: 3 }), false);
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: 0 }), false);
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: null }), false);
  assert.equal(freeReminderDue({ entitled: true, freeRemaining: 1 }), false);
  assert.equal(freeReminderDue({ entitled: false, freeRemaining: 1, status: 'dismissed' }), false);
  for (const lang of ['en', 'he', 'es']) {
    const tree = locale(lang);
    assert.equal(typeof lookup(tree, 'freeReminder.title'), 'string');
    assert.equal(typeof lookup(tree, 'freeReminder.body'), 'string');
  }
});

test('the trial offer shows on the first good answer and stays off the hard gate', () => {
  const answer = { entitled: false, status: undefined, stage: 'response', hasResponse: true, hasError: false };
  assert.equal(trialOfferDue(answer), true);
  assert.equal(trialOfferDue({ ...answer, hasError: true }), false);
  assert.equal(trialOfferDue({ ...answer, entitled: true }), false);
  assert.equal(trialOfferDue({ ...answer, stage: 'compose' }), false);
  assert.equal(trialOfferDue({ ...answer, status: 'shown' }), false);
  assert.equal(trialOfferDue({ ...answer, status: 'dismissed' }), false);
  assert.equal(trialOfferDue({ ...answer, introPaywallShown: true }), false);
  assert.equal(trialOfferVisible({ ...answer, holding: true, status: 'shown' }), true);
  assert.equal(trialOfferVisible({ ...answer, holding: false, status: 'shown' }), false);
  assert.equal(trialOfferVisible({ ...answer, holding: true, status: 'accepted' }), false);
  assert.equal(trialOfferVisible({ ...answer, holding: true, status: 'dismissed' }), false);
});

test('the first name claims moments that were asked without a profile', () => {
  const history = [{ id: 1 }, { id: 2, kidId: 'other' }, null];
  const claimed = claimUnscopedMoments(history, 'noa');
  assert.equal(claimed[0].kidId, 'noa');
  assert.equal(claimed[1].kidId, 'other');
  assert.equal(claimed[2], null);
  assert.equal(claimUnscopedMoments(claimed, 'noa'), claimed);
  assert.equal(claimUnscopedMoments(history, ''), history);
  assert.equal(claimUnscopedMoments(null, 'noa'), null);
});
