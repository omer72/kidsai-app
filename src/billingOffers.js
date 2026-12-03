// How a store offering becomes the two plans, and which Play option actually
// includes a free trial. Kept free of the RevenueCat plugin so tests can run
// the rules without a native bridge.

const PERIOD_UNIT = { day: 'day', week: 'week', month: 'month', year: 'year' };

function periodFromIso(iso) {
  const match = /^P(\d+)([DWMY])$/i.exec(String(iso || ''));
  if (!match) return null;
  const unit = { D: 'day', W: 'week', M: 'month', Y: 'year' }[match[2].toUpperCase()];
  const n = Number(match[1]);
  return unit && n > 0 ? { n, unit } : null;
}

export function periodFromPhase(phase) {
  const period = phase?.billingPeriod;
  if (period && typeof period === 'object') {
    const unit = PERIOD_UNIT[String(period.unit || '').toLowerCase()];
    const n = Number(period.value);
    if (unit && n > 0) return { n, unit };
    return periodFromIso(period.iso8601);
  }
  return periodFromIso(typeof period === 'string' ? period : '');
}

// RevenueCat sets freePhase when a pricing phase has amountMicros === 0.
// A missing freePhase still counts if the phases themselves say the price is 0.
export function isFreePhase(phase) {
  return !!phase && phase.price?.amountMicros === 0;
}

export function freePhaseOf(option) {
  if (!option || typeof option !== 'object') return null;
  if (isFreePhase(option.freePhase)) return option.freePhase;
  const phases = Array.isArray(option.pricingPhases) ? option.pricingPhases : [];
  return phases.find(isFreePhase) || null;
}

// The Play option that carries a free phase. Prefer the default when that
// default already includes one, otherwise the first option Play returned
// that does. Product ids are not rewritten here.
export function trialSubscriptionOption(product) {
  const options = Array.isArray(product?.subscriptionOptions) ? product.subscriptionOptions : [];
  const trials = options.filter((option) => freePhaseOf(option));
  if (!trials.length) return null;
  const defaultId = product?.defaultOption?.id;
  if (defaultId) {
    const preferred = trials.find((option) => option.id === defaultId);
    if (preferred) return preferred;
  }
  return trials[0];
}

export function introPeriodForPackage(pkg) {
  const intro = pkg?.product?.introPrice;
  const n = Number(intro?.periodNumberOfUnits);
  const unit = PERIOD_UNIT[String(intro?.periodUnit || '').toLowerCase()];
  if (n > 0 && unit) return { n, unit };
  return periodFromPhase(freePhaseOf(trialSubscriptionOption(pkg?.product)));
}

// purchasePackage buys the store product's default option. On Play, the free
// trial is often a separate offer (basePlanId:offerId) and is not that
// default. Buying the default then starts a paid plan and the trial count
// stays at zero. iOS intro offers ride on the package itself.
export function selectPurchaseTarget(pkg, platform) {
  if (!pkg) return { kind: 'none' };
  if (platform !== 'android') return { kind: 'package' };
  const option = trialSubscriptionOption(pkg.product);
  if (!option) return { kind: 'package' };
  if (freePhaseOf(pkg.product?.defaultOption)) return { kind: 'package' };
  return { kind: 'option', option };
}

// A store build may claim a trial only when a loaded product reports one.
// Web preview has no products, so it keeps the published 7-day wording.
export function headlineTrial(periods, { store }) {
  const list = Array.isArray(periods) ? periods : [];
  const period = list.find((item) => item && Number(item.n) > 0 && item.unit) || null;
  if (period) return { n: Number(period.n), unit: period.unit };
  if (store) return null;
  return { n: 7, unit: 'day' };
}

export function resolveOfferingPackages(offerings) {
  const current = offerings?.current || null;
  const packages = Array.isArray(current?.availablePackages) ? current.availablePackages : [];
  const byType = (type) => packages.find((pkg) => String(pkg?.packageType || '').toUpperCase() === type) || null;
  const monthly = current?.monthly
    || byType('MONTHLY')
    || packages.find((pkg) => /month/i.test(String(pkg?.identifier || '')))
    || null;
  const yearly = current?.annual
    || byType('ANNUAL')
    || packages.find((pkg) => /year|annual/i.test(String(pkg?.identifier || '')))
    || null;
  return {
    monthly,
    yearly,
    currentId: current?.identifier || null,
    empty: !monthly && !yearly,
  };
}
