// RevenueCat wrapper. Configured per-platform (iOS / Android). On web/desktop
// preview we short-circuit to a "not entitled" state and skip native calls.

import { Purchases, LOG_LEVEL } from '@revenuecat/purchases-capacitor';
import { attachAffiliateToRevenueCat } from './affiliate';
import { readInstallReferrer } from './installReferrer';
import { readAppLink } from './appLinks';
import { attributionAttributes, paywallEntryAttributes, resolveAttribution } from './attribution';
import { trackEntitlement } from './entitlementTracker';
import { markFunnel } from './funnel';

const IOS_API_KEY = (import.meta.env.VITE_RC_IOS_KEY || '').trim();
const ANDROID_API_KEY = (import.meta.env.VITE_RC_ANDROID_KEY || '').trim();
const ENTITLEMENT_ID = (import.meta.env.VITE_RC_ENTITLEMENT_ID || 'premium').trim();

let configured = false;
let listeners = new Set();
// Customer-info updates that arrive while (or just after) a restore runs are
// the restore itself, not a new purchase.
const RESTORE_WINDOW_MS = 15000;
let restoringUntil = 0;
let lastAttributes = '';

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

async function pushAttributes(attributes) {
  if (!configured || !Object.keys(attributes).length) return;
  await Purchases.getCustomerInfo(); // subscriber must exist before setAttributes
  await Purchases.setAttributes(attributes);
}

// Copies the install source onto the RevenueCat subscriber on every platform:
// the Play install referrer (Android) and the stored kidsit.ai app link
// (Universal Links / App Links, kidsit.ai/app?utm_...). Standard RevenueCat
// names ($mediaSource, $campaign, $adGroup, $creative) plus app_store_ct, so
// customers stop showing as "No Attribution". Call again after a new app link.
// Pushing the same values again is skipped.
export async function syncAttribution() {
  if (!configured) return;
  try {
    const attributes = attributionAttributes(resolveAttribution({
      install: await readInstallReferrer(),
      link: readAppLink(),
    }));
    const signature = JSON.stringify(attributes);
    if (!Object.keys(attributes).length || signature === lastAttributes) return;
    await pushAttributes(attributes);
    lastAttributes = signature;
  } catch (err) {
    console.log('[attribution] setAttributes failed', err?.message || String(err));
  }
}

// The screen that opened the paywall (first_moment, free_limit, add_child,
// settings), as the RevenueCat attribute paywall_entry. The latest one wins,
// so a purchase carries the entry that led to it.
export async function setPaywallEntryAttribute(entry) {
  try {
    await pushAttributes(paywallEntryAttributes(entry));
  } catch (err) {
    console.log('[attribution] paywall_entry failed', err?.message || String(err));
  }
}

// Every customer-info snapshot goes through here. A newly started trial or
// subscription (in-app purchase, offer code, store-side or web purchase) is
// reported to the funnel once; restores, sandbox purchases, renewals and
// "already subscribed" updates are not. See entitlementTracker.js.
function observeCustomerInfo(info, { restoring = false } = {}) {
  try {
    const active = info?.entitlements?.active?.[ENTITLEMENT_ID] || null;
    const started = trackEntitlement(active, { restoring: restoring || Date.now() < restoringUntil });
    if (started.step) markFunnel(started.step, { key: started.key });
  } catch {
    // Measurement must never break billing.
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
      observeCustomerInfo(info);
      const next = entitlementFromCustomerInfo(info);
      listeners.forEach((cb) => cb(next));
    });
    configured = true;
    attachAffiliateToRevenueCat();
    syncAttribution();
  }
  if (onUpdate) listeners.add(onUpdate);
  const { customerInfo } = await Purchases.getCustomerInfo();
  observeCustomerInfo(customerInfo);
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
  observeCustomerInfo(customerInfo);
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
    const { current } = offerings;
    if (!current) {
      console.log('[billing] getOfferings: no current offering set');
      return { monthly: null, yearly: null };
    }
    const monthly = current.monthly || current.availablePackages?.find((p) => /month/i.test(p.identifier)) || null;
    const yearly = current.annual || current.availablePackages?.find((p) => /year|annual/i.test(p.identifier)) || null;
    console.log('[billing] getOfferings: resolved', {
      monthly: monthly ? { id: monthly.identifier, productId: monthly.product?.identifier } : null,
      yearly: yearly ? { id: yearly.identifier, productId: yearly.product?.identifier } : null,
    });
    return { monthly, yearly };
  } catch (err) {
    console.log('[billing] getOfferings: error', err?.message || String(err));
    throw err;
  }
}

export async function purchasePackage(pkg) {
  if (!billingAvailable()) throw new Error('Purchases unavailable on this platform.');
  const { customerInfo } = await Purchases.purchasePackage({ aPackage: pkg });
  observeCustomerInfo(customerInfo);
  return entitlementFromCustomerInfo(customerInfo);
}

export async function restorePurchases() {
  if (!billingAvailable()) throw new Error('Purchases unavailable on this platform.');
  restoringUntil = Date.now() + RESTORE_WINDOW_MS;
  try {
    const { customerInfo } = await Purchases.restorePurchases();
    observeCustomerInfo(customerInfo, { restoring: true });
    return entitlementFromCustomerInfo(customerInfo);
  } finally {
    restoringUntil = Date.now() + RESTORE_WINDOW_MS;
  }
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
  const intro = pkg?.product?.introPrice;
  if (!intro) return null;
  const n = intro.periodNumberOfUnits;
  const unit = (intro.periodUnit || '').toLowerCase();
  if (!n || !unit) return null;
  // Structured so the UI can localize ("7-day" / "7 ימים") via i18n plurals.
  return { n, unit };
}
