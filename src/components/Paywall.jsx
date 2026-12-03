import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { IOSStatusBar } from './IOSFrame';
import { isAndroidPlatform, safeBottom, safeTop, storePlatform } from '../platform';
import { billingAvailable, getOfferings, introOfferPeriod, onBillingUpdate, presentCodeRedemptionSheet, priceString, purchasePackage, restorePurchases } from '../billing';
import { headlineTrial } from '../billingOffers';

const REDEEM_COOLDOWN_MS = 20000;

export function PaywallScreen({ mode = 'upgrade', onStart, onClose, onTrialStart, fullscreen, onPurchased, notice = null }) {
  const { t } = useTranslation();
  const isTrialStart = mode === 'trialStart';
  const [plan, setPlan] = useState('yearly');
  const [packages, setPackages] = useState({ monthly: null, yearly: null });
  const [packagesLoaded, setPackagesLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [redeemLockedUntil, setRedeemLockedUntil] = useState(0);
  const [, setNowTick] = useState(0);

  useEffect(() => {
    if (isTrialStart) { setPackagesLoaded(true); return; }
    if (!billingAvailable()) { setPackagesLoaded(true); return; }
    let mounted = true;
    getOfferings()
      .then((pkgs) => {
        if (!mounted) return;
        setPackages(pkgs);
        setPackagesLoaded(true);
        if (!pkgs?.monthly && !pkgs?.yearly) setError(t('paywall.productsUnavailable'));
      })
      .catch((err) => { if (mounted) { setError(err?.message || t('paywall.productsUnavailable')); setPackagesLoaded(true); } });
    return () => { mounted = false; };
  }, [isTrialStart]);

  const monthlyPkg = packages.monthly;
  const yearlyPkg = packages.yearly;
  const selectedPkg = plan === 'yearly' ? yearlyPkg : monthlyPkg;
  // Web preview has no store products, so it shows the published prices.
  // A store build never invents a price when the product failed to load.
  const yearlyPrice = priceString(yearlyPkg) || (billingAvailable() ? '' : '$59.99');
  const monthlyPrice = priceString(monthlyPkg) || (billingAvailable() ? '' : '$9.99');
  const trialPhrase = (period) => (period?.n && period?.unit
    ? t(`paywall.trialPeriod.${period.unit}`, { count: period.n, defaultValue: t('paywall.trialDefault') })
    : null);
  const yearlyPeriod = introOfferPeriod(yearlyPkg);
  const monthlyPeriod = introOfferPeriod(monthlyPkg);
  const yearlyTrial = trialPhrase(yearlyPeriod);
  const monthlyTrial = trialPhrase(monthlyPeriod);
  const trialPeriod = headlineTrial([yearlyPeriod, monthlyPeriod], { store: billingAvailable() });
  const trial = trialPeriod ? trialPhrase(trialPeriod) : null;

  const handlePurchase = async (which) => {
    setError('');
    const pkg = which === 'yearly' ? yearlyPkg : which === 'monthly' ? monthlyPkg : selectedPkg;
    if (which) setPlan(which);
    if (!billingAvailable()) {
      onStart?.();
      return;
    }
    if (!pkg) {
      setError(t('paywall.productsLoading'));
      return;
    }
    setBusy(true);
    try {
      const next = await purchasePackage(pkg);
      if (next.entitled) onPurchased?.(next);
      else setError(t('paywall.purchaseFailed'));
    } catch (err) {
      if (err?.userCancelled) return;
      setError(err?.message || t('paywall.genericError'));
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemCode = async () => {
    setError('');
    if (!billingAvailable()) {
      setError(t(storePlatform() === 'web' ? 'paywall.promoCodeUnavailableWeb' : 'paywall.promoCodeUnavailable'));
      return;
    }
    if (Date.now() < redeemLockedUntil) {
      setError(t('paywall.redeemInProgress'));
      return;
    }
    setRedeemLockedUntil(Date.now() + REDEEM_COOLDOWN_MS);
    try {
      await presentCodeRedemptionSheet();
    } catch (err) {
      setError(err?.message || t('paywall.genericError'));
    }
  };

  useEffect(() => {
    if (!billingAvailable()) return;
    return onBillingUpdate((next) => {
      if (next?.entitled) onPurchased?.(next);
    });
  }, [onPurchased]);

  useEffect(() => {
    if (redeemLockedUntil <= Date.now()) return;
    const id = setTimeout(() => setNowTick((n) => n + 1), redeemLockedUntil - Date.now());
    return () => clearTimeout(id);
  }, [redeemLockedUntil]);

  const redeemLocked = Date.now() < redeemLockedUntil;
  const store = storePlatform();
  const isAndroid = store === 'android';
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 932;
  // dense: Play's 640-tall slot hides the orb so the fine print fits.
  // snug: 6.1" and 6.3" keep the orb, with tighter spacing so it stays
  // below the top bar while the fine print stays on screen.
  const dense = viewportH <= 720;
  const snug = !dense && viewportH <= 890;
  const pricePair = yearlyPrice && monthlyPrice
    ? t('paywall.pricePair', { yearly: yearlyPrice, monthly: monthlyPrice })
    : '';

  const handleRestore = async () => {
    setError('');
    const store = storePlatform();
    if (!billingAvailable()) {
      setError(t(store === 'android' ? 'paywall.restoreUnavailableAndroid' : 'paywall.restoreUnavailable'));
      return;
    }
    setBusy(true);
    try {
      const next = await restorePurchases();
      if (next.entitled) onPurchased?.(next);
      else setError(t(store === 'android' ? 'paywall.noSubscriptionFoundAndroid' : store === 'web' ? 'paywall.noSubscriptionFoundWeb' : 'paywall.noSubscriptionFound'));
    } catch (err) {
      setError(err?.message || t('paywall.restoreFailed'));
    } finally {
      setBusy(false);
    }
  };

  const selectedTrial = plan === 'yearly' ? yearlyTrial : monthlyTrial;
  // ponytail: Play redeems subscription codes inside the Billing sheet at checkout, not via a separate URL.
  const showRedeemCode = window?.Capacitor?.getPlatform?.() !== 'android';
  const ctaLabel = busy
    ? t('common.working')
    : (selectedTrial
        ? t('paywall.ctaTrialStart', { trial: selectedTrial })
        : isTrialStart
          ? t('paywall.ctaTrialStart', { trial: t('paywall.trialDefault') })
          : (plan === 'yearly' ? t('paywall.ctaSubscribeYearly', { price: yearlyPrice }) : t('paywall.ctaSubscribeMonthly', { price: monthlyPrice })));

  const handleCTA = () => {
    if (isTrialStart) { onTrialStart?.(); return; }
    handlePurchase();
  };

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden', background: tokens.bg }}>
      {!fullscreen && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 }}>
          <IOSStatusBar dark={false}/>
        </div>
      )}
      {onClose && (
        <>
          <div data-paywall-bar aria-hidden="true" style={{
            position: 'absolute', top: 0, left: 0, right: 0, zIndex: 15,
            height: fullscreen ? `calc(${safeTop(0)} + ${dense ? 44 : snug ? 48 : 52}px)` : 102,
            background: tokens.bg,
            pointerEvents: 'none',
          }}/>
          <button data-paywall-close onClick={onClose} style={{
            position: 'absolute', top: fullscreen ? safeTop(12) : 58,
            insetInlineEnd: 'max(24px, var(--shot-sax, 0px))', zIndex: 20,
            width: 32, height: 32, borderRadius: 32, border: 'none',
            background: tokens.surface || '#fff', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Icon.Close s={14} c={tokens.ink2}/>
          </button>
        </>
      )}

      <div data-paywall-scroll style={{
        height: '100%', overflowY: 'auto', overflowX: 'hidden',
        padding: fullscreen
          ? `calc(${safeTop(0)} + ${dense ? 40 : snug ? 54 : 56}px) 22px ${safeBottom(dense ? 16 : snug ? 20 : 36)}`
          : '102px 22px 36px',
      }}>
        {!dense && <div style={{ display: 'flex', justifyContent: 'center', marginBottom: snug ? 8 : 14 }}>
          <div data-paywall-sparkle style={{
            width: snug ? 52 : 64, height: snug ? 52 : 64, borderRadius: 64, position: 'relative',
            background: `radial-gradient(circle at 35% 30%, ${tokens.primary} 0%, ${tokens.primaryInk} 80%)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: `0 16px 36px ${tokens.primary}40`,
          }}>
            <Icon.Sparkle s={26} c="#fff"/>
          </div>
        </div>}

        {notice && (
          <div data-paywall-notice role="status" style={{
            fontFamily: tokens.sans, fontSize: fs(13), fontWeight: 600, color: tokens.ink,
            textAlign: 'center', lineHeight: 1.35,
            background: tokens.surface || '#fff', borderRadius: 14,
            padding: '10px 14px', margin: dense ? '0 auto 8px' : '0 auto 12px', maxWidth: 320,
          }}>{notice}</div>
        )}

        <div data-paywall-headline style={{
          fontFamily: tokens.serif, fontSize: fs(dense ? 22 : snug ? 26 : 28), lineHeight: 1.08, color: tokens.ink,
          letterSpacing: -0.7, fontWeight: 500, textAlign: 'center', marginBottom: dense || snug ? 4 : 8,
          padding: '0 8px',
        }}>
          {t('paywall.headline1')}<br/>
          <span style={{ fontStyle: 'italic', color: tokens.primary }}>{t('paywall.headline2')}</span>
        </div>
        <div style={{
          fontFamily: tokens.sans, fontSize: fs(dense || snug ? 13 : 14), color: tokens.ink2, textAlign: 'center',
          maxWidth: 300, margin: dense ? '0 auto 8px' : snug ? '0 auto 10px' : '0 auto 16px', lineHeight: 1.35,
        }}>
          {trial ? t('paywall.subhead', { trial }) : t('paywall.subheadNoTrial')}
        </div>

        <div style={{
          background: '#FFF', borderRadius: 20, padding: dense || snug ? '8px 14px 2px' : '12px 16px 4px',
          border: `1px solid ${tokens.line}`, marginBottom: dense || snug ? 8 : 12,
        }}>
          {[
            { t: t('paywall.features.trackEveryChild.title'), s: t('paywall.features.trackEveryChild.body') },
            { t: t('paywall.features.patternDetection.title'), s: t('paywall.features.patternDetection.body') },
            { t: t('paywall.features.private.title'), s: t('paywall.features.private.body') },
          ].map((f, i, features) => (
            <div key={i} style={{
              display: 'flex', gap: 12, alignItems: 'flex-start',
              padding: dense ? '5px 0' : snug ? '6px 0' : '8px 0',
              borderBottom: i < features.length - 1 ? `1px solid ${tokens.line}` : 'none',
            }}>
              <div style={{
                width: 24, height: 24, borderRadius: 24, flexShrink: 0,
                background: tokens.primarySoft, color: tokens.primary,
                display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1,
              }}>
                <Icon.Check s={13} c={tokens.primary}/>
              </div>
              <div>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(dense || snug ? 13.5 : 14.5), fontWeight: 600, color: tokens.ink, marginBottom: 2 }}>{f.t}</div>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(dense || snug ? 12 : 13), color: tokens.ink2, lineHeight: dense || snug ? 1.3 : 1.45 }}>{f.s}</div>
              </div>
            </div>
          ))}
        </div>

        {!isTrialStart && (<>
        <div style={{ display: 'flex', flexDirection: 'column', gap: dense || snug ? 6 : 8, marginBottom: dense || snug ? 8 : 12 }}>
          {/* Yearly — direct purchase button. Tap = open Apple IAP sheet. */}
          <button
            onClick={() => handlePurchase('yearly')}
            disabled={busy || (billingAvailable() && (!packagesLoaded || !yearlyPkg))}
            style={{
              padding: dense || snug ? '10px 12px' : '14px 16px', borderRadius: 16,
              cursor: (busy || (billingAvailable() && (!packagesLoaded || !yearlyPkg))) ? 'progress' : 'pointer',
              textAlign: 'start',
              background: tokens.ink, border: 'none', color: '#fff', position: 'relative',
              boxShadow: (busy || (billingAvailable() && (!packagesLoaded || !yearlyPkg))) ? 'none' : `0 14px 28px ${tokens.ink}30`,
              opacity: (billingAvailable() && (!packagesLoaded || !yearlyPkg)) ? 0.6 : 1,
            }}>
            <div style={{
              position: 'absolute', top: -10, insetInlineEnd: 16,
              background: tokens.primary, color: '#fff',
              fontFamily: tokens.sans, fontSize: fs(10), fontWeight: 700,
              padding: '4px 10px', borderRadius: 999, letterSpacing: 0.6,
            }}>{t('paywall.bestValue')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(dense || snug ? 15 : 16), fontWeight: 700, marginBottom: dense || snug ? 2 : 4 }}>
                  {t('paywall.yearly')}
                </div>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(13), opacity: 0.85, lineHeight: 1.35 }}>
                  {(billingAvailable() && !packagesLoaded)
                    ? t('common.working')
                    : (billingAvailable() && !yearlyPkg)
                      ? t('paywall.priceUnavailable')
                      : yearlyTrial
                        ? t('paywall.trialThenYearly', { trial: yearlyTrial, price: yearlyPrice })
                        : t('paywall.billedYearly', { price: yearlyPrice })}
                </div>
              </div>
              <Icon.ArrowRight s={18} c="#fff"/>
            </div>
          </button>

          {/* Monthly — direct purchase button. */}
          <button
            onClick={() => handlePurchase('monthly')}
            disabled={busy || (billingAvailable() && (!packagesLoaded || !monthlyPkg))}
            style={{
              padding: dense || snug ? '10px 12px' : '14px 16px', borderRadius: 16,
              cursor: (busy || (billingAvailable() && (!packagesLoaded || !monthlyPkg))) ? 'progress' : 'pointer',
              textAlign: 'start',
              background: '#FFF', border: `2px solid ${tokens.line}`,
              opacity: (billingAvailable() && (!packagesLoaded || !monthlyPkg)) ? 0.6 : 1,
            }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(dense || snug ? 15 : 16), fontWeight: 700, color: tokens.ink, marginBottom: dense || snug ? 2 : 4 }}>
                  {t('paywall.monthly')}
                </div>
                <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.35 }}>
                  {!packagesLoaded
                    ? t('common.working')
                    : (billingAvailable() && !monthlyPkg)
                      ? t('paywall.priceUnavailable')
                      : monthlyTrial
                        ? t('paywall.trialThenMonthly', { trial: monthlyTrial, price: monthlyPrice })
                        : t('paywall.billedMonthly', { price: monthlyPrice })}
                </div>
              </div>
              <Icon.ArrowRight s={18} c={tokens.ink2}/>
            </div>
          </button>
        </div>

        {showRedeemCode && (
          <button onClick={handleRedeemCode} disabled={busy || redeemLocked} style={{
            width: '100%', marginBottom: 10, padding: '10px 14px', borderRadius: 12,
            background: tokens.primarySoft, border: `1px solid ${tokens.primary}33`,
            cursor: (busy || redeemLocked) ? 'not-allowed' : 'pointer',
            opacity: redeemLocked ? 0.6 : 1,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            color: tokens.primary, fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600,
          }}>
            <Icon.Sparkle s={14} c={tokens.primary}/>
            {redeemLocked ? t('paywall.redeemWaiting') : t('paywall.redeemCode')}
          </button>
        )}
        </>)}

        {error && (
          <div style={{
            marginBottom: 12, padding: '10px 12px', borderRadius: 12,
            background: `${tokens.danger}14`, border: `1px solid ${tokens.danger}40`,
            fontFamily: tokens.sans, fontSize: fs(13), color: tokens.danger, lineHeight: 1.4,
          }}>{error}</div>
        )}

        {isTrialStart && (
          <button onClick={handleCTA} disabled={busy} style={{
            width: '100%', padding: '17px 20px', borderRadius: 16, border: 'none',
            background: busy ? tokens.surfaceAlt : tokens.ink,
            color: busy ? tokens.ink3 : '#fff',
            cursor: busy ? 'not-allowed' : 'pointer',
            fontFamily: tokens.sans, fontSize: fs(16), fontWeight: 600,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            boxShadow: busy ? 'none' : `0 14px 28px ${tokens.ink}30`,
          }}>
            {ctaLabel}
          </button>
        )}
        {onStart && !isTrialStart && (
          <div style={{ textAlign: 'center', marginTop: dense ? 4 : 8, marginBottom: 2 }}>
            <button onClick={onStart} disabled={busy} style={{
              background: 'transparent', border: 'none',
              padding: '10px 16px', cursor: busy ? 'not-allowed' : 'pointer',
              color: tokens.ink2, fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500,
              textDecoration: 'underline', textUnderlineOffset: 4,
            }}>{t('paywall.maybeLater')}</button>
          </div>
        )}
        <div data-paywall-fine style={{
          textAlign: 'center', marginTop: dense || snug ? 6 : 10,
          fontFamily: tokens.sans, fontSize: fs(dense || snug ? 10.5 : 11), color: tokens.ink3, lineHeight: dense || snug ? 1.4 : 1.55,
        }}>
          {isTrialStart
            ? t('paywall.trialStartFooter')
            : isAndroid
              ? <Trans
                  i18nKey={pricePair ? 'paywall.autoRenewDisclosureAndroid' : 'paywall.autoRenewDisclosureAndroidNoPrice'}
                  values={pricePair ? { price: pricePair } : undefined}
                  components={{ store: (
                    <a href="https://play.google.com/store/account/subscriptions?package=ai.kidsit.app" target="_blank" rel="noopener noreferrer"
                       style={{ color: tokens.ink2, textDecoration: 'underline' }} />
                  ) }}
                />
              : t(
                  pricePair
                    ? (store === 'web' ? 'paywall.autoRenewDisclosureWeb' : 'paywall.autoRenewDisclosure')
                    : (store === 'web' ? 'paywall.autoRenewDisclosureWebNoPrice' : 'paywall.autoRenewDisclosureNoPrice'),
                  pricePair ? { price: pricePair } : undefined,
                )}
          {(yearlyTrial || monthlyTrial) ? ` ${t('paywall.trialForfeiture')}` : ''}
          <br/>
          {!isTrialStart && (
            <>
              <button onClick={handleRestore} disabled={busy} style={{
                background: 'transparent', border: 'none', padding: 0, cursor: busy ? 'not-allowed' : 'pointer',
                color: tokens.ink2, fontFamily: tokens.sans, fontSize: fs(11), textDecoration: 'underline',
              }}>{t('common.restorePurchase')}</button>
              {' · '}
            </>
          )}
          <a href="https://kidsit.ai/terms" target="_blank" rel="noopener noreferrer"
             style={{ color: tokens.ink2, textDecoration: 'underline' }}>{t('common.terms')}</a>
          {' · '}
          <a href="https://kidsit.ai/privacy" target="_blank" rel="noopener noreferrer"
             style={{ color: tokens.ink2, textDecoration: 'underline' }}>{t('common.privacy')}</a>
        </div>
      </div>
    </div>
  );
}
