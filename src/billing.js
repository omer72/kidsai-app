// RevenueCat wrapper. Configured per-platform (iOS / Android). On web/desktop
// preview we short-circuit to a "not entitled" state and skip native calls.

import { Purchases, LOG_LEVEL } from '@revenuecat/purchases-capacitor';
import { attachAffiliateToRevenueCat } from './affiliate';
import { readInstallReferrer, referrerAttributes } from './installReferrer';
import { introPeriodForPackage, resolveOfferingPackages, selectPurchaseTarget } from './billingOffers';

const IOS_API_KEY = (import.meta.env.VITE_RC_IOS_KEY || '').trim();
const ANDROID_API_KEY = (import.meta.env.VITE_RC_ANDROID_KEY || '').trim();
const ENTITLEMENT_ID = (import.meta.env.VITE_RC_ENTITLEMENT_ID || 'premium').trim();

let configured = false;
let listeners = new Set();

function isNative() {
  return !!(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.());
}

function platform() {
  return typeof window !== 'undefined' ? window.Capacitor?.getPlatform?.() : null;
}

function platformKey() {
  const p = platform();
  if (p === 'ios') return IOS_API_KEY;
  if (p === 'android') return ANDROID_API_KEY;
  return '';
}

export function billingAvailable() {
  return isNative() && !!platformKey();
}

// Android: copy the Play install referrer (utm_* only) onto the RevenueCat
// subscriber as $mediaSource / $campaign, so customers stop showing as
// "No Attribution". Setting the same values again on later launches is a no-op.
async function attachInstallReferrer() {
  try {
    const attributes = referrerAttributes(await readInstallReferrer());
    if (!Object.keys(attributes).length) return;
    await Purchases.getCustomerInfo(); // subscriber must exist before setAttributes
    await Purchases.setAttributes(attributes);
  } catch (err) {
    console.log('[referrer] setAttributes failed', err?.message || String(err));
  }
}

function entitlementFromCustomerInfo(info) {
  const active = info?.entitlements?.active?.[ENTITLEMENT_ID];
  if (!active) return { entitled: false, productId: null, expiresAt: null, inTrial: false, willRenew: false };
  return {
    entitled: true,
    productId: active.productIdentifier || null,
    expiresAt: active.expirationDate ? new Date(active.expirationDate).getTime() : null,
    inTrial: active.periodType === 'INTRO' || active.periodType === 'TRIAL',
    willRenew: !!active.willRenew,
  };
}

export async function initBilling(onUpdate) {
  if (!billingAvailable()) return { entitled: false, productId: null, expiresAt: null, inTrial: false, willRenew: false };
  if (!configured) {
    await Purchases.setLogLevel({ level: LOG_LEVEL.WARN });
    await Purchases.configure({ apiKey: platformKey() });
    // Apple Search Ads attribution (AdServices, no ATT prompt). iOS 14.3+; a failure must not block billing.
    if (platform() === 'ios') Purchases.enableAdServicesAttributionTokenCollection().catch(() => {});
    Purchases.addCustomerInfoUpdateListener((info) => {
      const next = entitlementFromCustomerInfo(info);
      listeners.forEach((cb) => cb(next));
    });
    configured = true;
    attachAffiliateToRevenueCat();
    attachInstallReferrer();
  }
  if (onUpdate) listeners.add(onUpdate);
  const { customerInfo } = await Purchases.getCustomerInfo();
  return entitlementFromCustomerInfo(customerInfo);
}

// RevenueCat app user ID — sent to the backend as X-RC-User so it can verify
// the entitlement. Null on web preview or before Purchases is configured.
export async function getAppUserId() {
  if (!billingAvailable()) return null;
  try {
    return (await Purchases.getAppUserID()).appUserID || null;
  } catch {
    return null;
  }
}

export function offUpdate(cb) {
  listeners.delete(cb);
}

export function onBillingUpdate(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export async function refreshEntitlement() {
  if (!billingAvailable()) return { entitled: false, productId: null, expiresAt: null, inTrial: false, willRenew: false };
  const { customerInfo } = await Purchases.getCustomerInfo();
  return entitlementFromCustomerInfo(customerInfo);
}

export async function getOfferings() {
  if (!billingAvailable()) {
    console.log('[billing] getOfferings: billing not available');
    return { monthly: null, yearly: null };
  }
  try {
    const offerings = await Purchases.getOfferings();
    console.log('[billing] getOfferings: full raw response', JSON.stringify({
      currentId: offerings.current?.identifier,
      currentMonthlyExists: !!offerings.current?.monthly,
      currentMonthlyProductId: offerings.current?.monthly?.product?.identifier,
      currentAnnualExists: !!offerings.current?.annual,
      currentAnnualProductId: offerings.current?.annual?.product?.identifier,
      availablePackagesCount: offerings.current?.availablePackages?.length,
      availablePackageIds: offerings.current?.availablePackages?.map((p) => ({
        id: p.identifier, productId: p.product?.identifier, productType: p.product?.productCategory,
      })),
      allOfferingIds: Object.keys(offerings.all || {}),
    }, null, 2));
    const resolved = resolveOfferingPackages(offerings);
    if (!offerings.current) console.log('[billing] getOfferings: no current offering set');
    console.log('[billing] getOfferings: resolved', {
      currentId: resolved.currentId,
      empty: resolved.empty,
      monthly: resolved.monthly ? { id: resolved.monthly.identifier, productId: resolved.monthly.product?.identifier } : null,
      yearly: resolved.yearly ? {
        id: resolved.yearly.identifier,
        productId: resolved.yearly.product?.identifier,
        defaultOption: resolved.yearly.product?.defaultOption?.id || null,
        optionIds: (resolved.yearly.product?.subscriptionOptions || []).map((option) => option.id),
        trialOption: selectPurchaseTarget(resolved.yearly, platform()).kind,
      } : null,
    });
    return resolved;
  } catch (err) {
    console.log('[billing] getOfferings: error', err?.message || String(err));
    throw err;
  }
}

export async function purchasePackage(pkg) {
  if (!billingAvailable()) throw new Error('Purchases unavailable on this platform.');
  const target = selectPurchaseTarget(pkg, platform());
  // Play: buy the free-trial offer when it is not the default option.
  // The product id stays the one RevenueCat returned. iOS keeps purchasePackage,
  // which is what applies an App Store introductory offer.
  if (target.kind === 'option') {
    console.log('[billing] purchase trial option', target.option.id);
    const { customerInfo } = await Purchases.purchaseSubscriptionOption({ subscriptionOption: target.option });
    return entitlementFromCustomerInfo(customerInfo);
  }
  const { customerInfo } = await Purchases.purchasePackage({ aPackage: pkg });
  return entitlementFromCustomerInfo(customerInfo);
}

export async function restorePurchases() {
  if (!billingAvailable()) throw new Error('Purchases unavailable on this platform.');
  const { customerInfo } = await Purchases.restorePurchases();
  return entitlementFromCustomerInfo(customerInfo);
}

export async function presentCodeRedemptionSheet() {
  if (!billingAvailable()) throw new Error('Promo codes can only be redeemed in the store build.');
  if (platform() === 'android') {
    window.open('https://play.google.com/redeem', '_blank');
    return;
  }
  await Purchases.presentCodeRedemptionSheet();
}

export function priceString(pkg) {
  if (!pkg) return '';
  return pkg.product?.priceString || pkg.product?.price || '';
}

export function introOfferPeriod(pkg) {
  // iOS reads introPrice. Android reads the free phase on the Play offer
  // when introPrice is empty. Structured for i18n plurals ("7-day" / "7 ימים").
  return introPeriodForPackage(pkg);
}
