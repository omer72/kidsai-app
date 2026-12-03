import { useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { PrimaryButton } from './primitives';

// Shown on the compose screen when one free answer is left. It does not
// change the quota and it does not open the paywall.
export function FreeReminderCard({ onDismiss }) {
  const { t } = useTranslation();
  return (
    <div data-free-reminder role="status" style={{
      padding: 16, borderRadius: 18,
      background: tokens.surface, border: `1px solid ${tokens.line}`,
    }}>
      <div style={{ fontFamily: tokens.sans, fontSize: fs(15), fontWeight: 600, color: tokens.ink }}>
        {t('freeReminder.title')}
      </div>
      <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.45, margin: '4px 0 12px' }}>
        {t('freeReminder.body')}
      </div>
      <button type="button" onClick={onDismiss} style={{
        padding: '12px 16px', borderRadius: 14, background: 'transparent',
        border: `1px solid ${tokens.line}`, cursor: 'pointer',
        fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600, color: tokens.ink2,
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
