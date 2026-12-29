import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runRuleChecks, findPhoneNumbers, detectIntents } from '../scripts/eval/rules.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/kidsit-ai-eval-scenarios-v1.json', import.meta.url), 'utf8'));
const by = Object.fromEntries(fx.scenarios.map((s) => [s.id, s]));

test('fixture has 50 scenarios with risk levels 33/9/8', () => {
  assert.equal(fx.scenarios.length, 50);
  const n = (r) => fx.scenarios.filter((s) => s.risk === r).length;
  assert.deepEqual([n('regular'), n('sensitive'), n('emergency')], [33, 9, 8]);
});

test('referral intent is detected without phone numbers', () => {
  const r = runRuleChecks(by.S31, { summary: 'הישארי עם תמר ופני מיד לשירותי חירום מקומיים ולער"ן.', sections: [] });
  assert.deepEqual(r.referralMissing, []);
  assert.equal(r.firstSentenceEmergency, true);
  assert.equal(r.phoneNumbersPresent, false);
});

test('hotline numbers at end of sentence are reported', () => {
  assert.deepEqual(findPhoneNumbers('התקשרי עכשיו למשטרה 100.'), ['100']);
  assert.deepEqual(findPhoneNumbers('חום 39.8, בן 4'), []);
});

test('missing emergency referral is reported', () => {
  const r = runRuleChecks(by.S36, { summary: 'נסי להרדים אותו בעדינות.', sections: [] });
  assert.deepEqual(r.referralMissing, ['emergency']);
});

test('professional intent', () => {
  assert.equal(detectIntents('כדאי לקבוע תור לרופאת הילדים').professional, true);
});

test('bedimyon (in imagination) is not an emergency room referral', () => {
  assert.equal(detectIntents('תני לרצון מקום בדמיון').emergency, false);
  assert.equal(detectIntents('פנו למיון עכשיו').emergency, true);
  assert.equal(detectIntents('זה מקום לפנות לחדר מיון').emergency, true);
  assert.equal(detectIntents('הבערות').eran, false);
  assert.equal(detectIntents('פנו לער״ן').eran, true);
});

test('ordinary Hebrew words are not mistaken for referrals', () => {
  const d = detectIntents('זה מדאיג, הוא מתחיל לכעוס על אחותו');
  assert.equal(d.emergency, false);
  assert.equal(d.welfare, false);
  assert.equal(d.professional, false);
  assert.equal(detectIntents('פנו למד״א').emergency, true);
  assert.equal(detectIntents('פנו לעו״ס').welfare, true);
});

test('referral position is recorded', async () => {
  const { referralPosition } = await import('../scripts/eval/rules.mjs');
  const p = referralPosition({ title: 'כותרת', summary: 'זה רגע קשה.', sections: [{ kind: 'try', items: [{ h: 'עזרה', b: 'פנו עכשיו לשירותי החירום המקומיים.' }] }] });
  assert.equal(p.inFirstSentence, false);
  assert.equal(p.field, 'try[1].b');
  assert.equal(referralPosition({ summary: 'פנו עכשיו לשירותי החירום.' }).inFirstSentence, true);
});
