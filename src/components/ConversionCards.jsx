import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { PrimaryButton } from './primitives';
import { markFunnel } from '../funnel';

// The funnel step fires when the card is actually on screen, once. markFunnel
// itself is also once per install.
export function FreeReminderCard({ onDismiss }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== 'function') {
      markFunnel('free_reminder_shown');
      return undefined;
    }
    let sent = false;
    const observer = new IntersectionObserver((entries) => {
      if (sent) return;
      if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) {
        sent = true;
        markFunnel('free_reminder_shown');
        observer.disconnect();
      }
    }, { threshold: [0.5] });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} data-free-reminder role="status" style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '6px 10px', borderRadius: 12,
      background: tokens.surface, border: `1px solid ${tokens.line}`,
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontFamily: tokens.sans, fontSize: fs(13), fontWeight: 600, color: tokens.ink, lineHeight: 1.3,
        }}>
          {t('freeReminder.title')}
        </div>
        <div style={{ fontFamily: tokens.sans, fontSize: fs(12), color: tokens.ink2, lineHeight: 1.3 }}>
          {t('freeReminder.body')}
        </div>
      </div>
      <button type="button" onClick={onDismiss} style={{
        padding: '6px 10px', borderRadius: 10, background: 'transparent', flexShrink: 0,
        border: `1px solid ${tokens.line}`, cursor: 'pointer',
        fontFamily: tokens.sans, fontSize: fs(13), fontWeight: 600, color: tokens.ink2,
      }}>{t('freeReminder.dismiss')}</button>
    </div>
  );
}

// Shown on the answer itself, under the summary. It does not cover the
// answer and it does not start a purchase: accepting opens the existing
// store paywall (App Store / Play billing).
export function TrialOfferCard({ onAccept, onDismiss }) {
  const { t } = useTranslation();
  return (
    <div data-trial-offer role="region" aria-label={t('trialOffer.title')} style={{
      marginBottom: 12, padding: 16, borderRadius: 18,
      background: tokens.primarySoft, border: `1px solid ${tokens.primary}40`,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: tokens.sans, fontSize: fs(15), fontWeight: 600, color: tokens.ink }}>
            {t('trialOffer.title')}
          </div>
          <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.45, marginTop: 4 }}>
            {t('trialOffer.body')}
          </div>
        </div>
        <button
          data-trial-offer-dismiss
          type="button"
          aria-label={t('trialOffer.dismiss')}
          onClick={onDismiss}
          style={{
            width: 32, height: 32, borderRadius: 32, border: 'none', background: 'transparent',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}
        >
          <Icon.Close s={14} c={tokens.ink2}/>
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <PrimaryButton onClick={onAccept} style={{ flex: 1 }}>{t('trialOffer.cta')}</PrimaryButton>
        <button type="button" onClick={onDismiss} style={{
          padding: '14px 16px', borderRadius: 14, background: 'transparent',
          border: `1px solid ${tokens.line}`, cursor: 'pointer',
          fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500, color: tokens.ink2,
        }}>{t('trialOffer.dismiss')}</button>
      </div>
    </div>
  );
}
