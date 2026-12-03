import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  freePhaseOf,
  headlineTrial,
  introPeriodForPackage,
  resolveOfferingPackages,
  selectPurchaseTarget,
  trialSubscriptionOption,
} from '../src/billingOffers.js';

const weekFree = {
  billingPeriod: { unit: 'WEEK', value: 1, iso8601: 'P1W' },
  price: { amountMicros: 0, currencyCode: 'USD', formatted: '$0.00' },
};

function playProduct({ defaultHasTrial = false } = {}) {
  const base = {
    id: 'yearly-autorenewing',
    isBasePlan: true,
    freePhase: null,
    pricingPhases: [{ price: { amountMicros: 59990000 } }],
  };
  const trial = {
    id: 'yearly-autorenewing:freetrial-1week',
    isBasePlan: false,
    freePhase: weekFree,
    pricingPhases: [weekFree, { price: { amountMicros: 59990000 } }],
  };
  return {
    identifier: 'kidsit_yearly',
    introPrice: null,
    defaultOption: defaultHasTrial ? trial : base,
    subscriptionOptions: [base, trial],
  };
}

test('Play purchases the free-trial offer when it is not the default option', () => {
  const pkg = { identifier: '$rc_annual', product: playProduct() };
  const target = selectPurchaseTarget(pkg, 'android');
  assert.equal(target.kind, 'option');
  assert.equal(target.option.id, 'yearly-autorenewing:freetrial-1week');
  assert.deepEqual(introPeriodForPackage(pkg), { n: 1, unit: 'week' });
});

test('a default option that already has a free phase stays on purchasePackage', () => {
  const pkg = { product: playProduct({ defaultHasTrial: true }) };
  assert.equal(selectPurchaseTarget(pkg, 'android').kind, 'package');
  assert.equal(selectPurchaseTarget(pkg, 'ios').kind, 'package');
  assert.equal(selectPurchaseTarget(null, 'android').kind, 'none');
});

test('iOS introPrice still describes the trial when Play options are absent', () => {
  const pkg = {
    product: {
      introPrice: { periodNumberOfUnits: 7, periodUnit: 'DAY' },
      subscriptionOptions: null,
    },
  };
  assert.deepEqual(introPeriodForPackage(pkg), { n: 7, unit: 'day' });
  assert.equal(selectPurchaseTarget(pkg, 'ios').kind, 'package');
  assert.equal(trialSubscriptionOption(pkg.product), null);
});

test('a free phase is found from pricing phases when freePhase was left empty', () => {
  const option = {
    id: 'yearly-autorenewing:freetrial-1week',
    freePhase: null,
    pricingPhases: [weekFree],
  };
  assert.equal(freePhaseOf(option), weekFree);
  assert.equal(trialSubscriptionOption({ subscriptionOptions: [option] }).id, option.id);
});

test('packages resolve by package type when the identifier is not monthly or annual', () => {
  const monthly = { identifier: 'base-m', packageType: 'MONTHLY', product: { identifier: 'kidsit_monthly' } };
  const yearly = { identifier: 'base-y', packageType: 'ANNUAL', product: { identifier: 'kidsit_yearly' } };
  const resolved = resolveOfferingPackages({
    current: { identifier: 'default', monthly: null, annual: null, availablePackages: [monthly, yearly] },
  });
  assert.equal(resolved.monthly, monthly);
  assert.equal(resolved.yearly, yearly);
  assert.equal(resolved.empty, false);
  assert.equal(resolved.currentId, 'default');
});

test('a store build does not claim a trial the product did not report', () => {
  assert.equal(headlineTrial([null, null], { store: true }), null);
  assert.deepEqual(headlineTrial([{ n: 1, unit: 'week' }, null], { store: true }), { n: 1, unit: 'week' });
  assert.deepEqual(headlineTrial([], { store: false }), { n: 7, unit: 'day' });
  for (const lang of ['en', 'he', 'es']) {
    const tree = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url)));
    assert.match(tree.paywall.trialThenYearly, /\{\{trial\}\}/);
    assert.match(tree.paywall.trialThenMonthly, /\{\{trial\}\}/);
    assert.match(tree.paywall.ctaTrialStart, /\{\{trial\}\}/);
    assert.equal(tree.paywall.trialThenYearly.includes('7'), false);
    assert.match(tree.paywall.autoRenewDisclosureNoPrice, /./);
    assert.equal(tree.paywall.autoRenewDisclosureNoPrice.includes('{{price}}'), false);
    assert.equal(tree.paywall.autoRenewDisclosure.includes('forfeited') || tree.paywall.autoRenewDisclosure.includes('חינמית') || tree.paywall.autoRenewDisclosure.includes('prueba gratuita'), false);
    assert.equal(typeof tree.paywall.trialForfeiture, 'string');
  }
});

test('an offering with no plans is empty and does not invent packages', () => {
  const resolved = resolveOfferingPackages({ current: { identifier: 'default', availablePackages: [] } });
  assert.equal(resolved.monthly, null);
  assert.equal(resolved.yearly, null);
  assert.equal(resolved.empty, true);
  assert.deepEqual(resolveOfferingPackages(null), { monthly: null, yearly: null, currentId: null, empty: true });
});
