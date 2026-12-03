import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { applyTheme, applyFontSize, tokens, fs } from './theme';
import { loadSettings, saveSettings, loadKids, saveKids, loadHistory, saveHistory, appendHistory, updateHistoryEntry, clearAll, loadDigestMeta, saveDigestMeta } from './storage';
import { AccessError, getGuidance, hasApiKey } from './openai';
import { normalizeGuidance } from './taxonomy';
import { aggregateDigest, digestConfig, noteDigestOpened } from './digest';
import { cancelDigestNotification } from './notifications';
import { initBilling, offUpdate, refreshEntitlement, billingAvailable } from './billing';
import { InAppReview } from '@capacitor-community/in-app-review';
import { demoResponse, INTAKE_QUESTIONS } from './constants';
import { Icon } from './components/Icons';
import { IOSDevice } from './components/IOSFrame';
import { TabBar, ConfirmDialog, PrimaryButton } from './components/primitives';
import { WelcomeScreen } from './components/Welcome';
import { OnboardingScreen } from './components/Onboarding';
import { PaywallScreen } from './components/Paywall';
import { FlowA } from './components/FlowA';
import { FlowB } from './components/FlowB';
import { ThinkingScreen } from './components/Thinking';
import { ResponseScreen } from './components/Response';
import { FollowupScreen } from './components/Followup';
import { HistoryScreen } from './components/History';
import { KidsScreen, newKid, EMPTY_FORM } from './components/Kids';
import { SettingsScreen } from './components/Settings';
import { SubscriptionScreen } from './components/TrialScreens';
import { AIConsentModal } from './components/AIConsent';
import { DigestBanner, DigestScreen } from './components/Digest';
import { FreeReminderCard, TrialOfferCard } from './components/ConversionCards';

import { INSET_TOP_MIN, isNativeApp } from './platform';
import { useHardwareBack } from './backbutton';
import { flushFunnel, initFunnel, markFunnel, setFunnelContext } from './funnel';
import { captureAppLink, navigationForAppLink } from './appLinks';
import { claimUnscopedMoments, firstChildName, freeReminderDue, showFirstQuestionPrompts, trialOfferDue, trialOfferVisible } from './conversion';

// Positive closes (Helped / Really helped) before the store review prompt.
const REVIEW_AFTER_POSITIVE = 1;

const FRAME_W = 402;
const FRAME_H = 874;

function readViewport() {
  if (typeof window === 'undefined') return { w: FRAME_W, h: FRAME_H, fullscreen: false, scale: 1 };
  const w = window.innerWidth;
  const h = window.innerHeight;
  const native = window.Capacitor && (window.Capacitor.isNativePlatform?.() || window.Capacitor.isNative);
  const narrow = w < 500;
  const short = h < 700;
  const fullscreen = !!(native || narrow || short);
  const scale = fullscreen ? 1 : Math.min(1, (h - 40) / FRAME_H, (w - 40) / FRAME_W);
  return { w, h, fullscreen, scale };
}

function useViewport() {
  const [v, setV] = useState(readViewport);
  useEffect(() => {
    const onResize = () => setV(readViewport());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return v;
}

function MainApp({ settings, setSettings, kids, setKids, history, setHistory, setEntryFeedback, onClearData, fullscreen, billing, onBillingChange, digestMeta, setDigestMeta, appLinkSeq = 0 }) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState('home');
  const [firstKidName, setFirstKidName] = useState('');
  const [activeKidId, setActiveKidId] = useState(kids[0]?.id || null);
  const [flowState, setFlowState] = useState({ stage: 'compose', story: '', ctx: null, response: null, error: null });
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [paywallNotice, setPaywallNotice] = useState(null);
  const [subscriptionOpen, setSubscriptionOpen] = useState(false);
  const [firstKidPending, setFirstKidPending] = useState(false); // intake open for a just-added first kid
  const [intakeKidId, setIntakeKidId] = useState(null); // opens that kid's intake when the Kids tab mounts
  const [consentRequest, setConsentRequest] = useState(null); // resolver for an in-flight consent ask
  const [digestOpen, setDigestOpen] = useState(false);
  const [kidsEditing, setKidsEditing] = useState(false);
  const [trialHolding, setTrialHolding] = useState(false);
  const appliedLink = useRef(0);
  const scrollRef = useRef(null);
  const onKidsEditing = useCallback((editing) => setKidsEditing(!!editing), []);

  // Cold launch only. A link while the app is open does not bump appLinkSeq,
  // and an open kid editor blocks even a late launch URL: its text is local
  // to the Kids screen and a tab change would discard it. Paywall and a chat
  // draft are left in place below.
  useEffect(() => {
    if (!appLinkSeq || appliedLink.current === appLinkSeq) return;
    appliedLink.current = appLinkSeq;
    const next = navigationForAppLink(flowState, { editingKid: kidsEditing });
    if (!next) return;
    setTab(next.tab);
    if (next.flow) {
      setDigestOpen(false);
      setFlowState(next.flow);
    }
  }, [appLinkSeq, flowState, kidsEditing]);

  // The answer screen can be scrolled. Coming back to compose must start at
  // the top, or the reminder (and the mic) open already off-screen.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [flowState.stage]);

  const entitled = !!billing?.entitled;
  const inTrial = !!billing?.inTrial;
  const visibleKids = useMemo(() => (entitled ? kids : kids.slice(0, 1)), [kids, entitled]);
  const lockedKidCount = kids.length - visibleKids.length;

  useEffect(() => {
    if (!entitled && activeKidId && !visibleKids.find((k) => k.id === activeKidId)) {
      setActiveKidId(visibleKids[0]?.id || null);
    }
  }, [entitled, activeKidId, visibleKids]);

  const activeKid = useMemo(() => visibleKids.find((k) => k.id === activeKidId) || visibleKids[0], [visibleKids, activeKidId]);

  const trialDue = trialOfferDue({
    entitled,
    status: settings.trialOffer,
    introPaywallShown: !!settings.introPaywallShown,
    stage: flowState.stage,
    hasResponse: !!flowState.response,
    hasError: !!flowState.error,
  });
  useEffect(() => {
    if (!trialDue) return;
    setTrialHolding(true);
    markFunnel('trial_offer_shown');
    setSettings((prev) => (prev.trialOffer ? prev : { ...prev, trialOffer: 'shown' }));
  }, [trialDue]);
  useEffect(() => {
    if (flowState.stage !== 'response') setTrialHolding(false);
  }, [flowState.stage]);
  const trialVisible = trialOfferVisible({
    entitled,
    status: settings.trialOffer,
    stage: flowState.stage,
    hasResponse: !!flowState.response,
    hasError: !!flowState.error,
    holding: trialHolding,
  });
  const dismissTrialOffer = () => {
    setTrialHolding(false);
    setSettings((prev) => ({ ...prev, trialOffer: 'dismissed' }));
    markFunnel('trial_offer_dismissed');
  };
  const acceptTrialOffer = () => {
    setTrialHolding(false);
    setSettings((prev) => ({ ...prev, trialOffer: 'accepted' }));
    markFunnel('trial_offer_accepted');
    openPaywall('first_moment');
  };
  const FlowComponent = settings.flow === 'B' ? FlowB : FlowA;

  // Apple Review 5.1.2(i) — require explicit consent before any data leaves
  // the device for OpenAI. Resolves true once the user has agreed (now or
  // previously), false if they decline. Flows call this before recording so
  // voice never reaches transcription without consent; submit re-checks as a
  // backstop (typed-only path, or consent revoked in Settings).
  const ensureConsent = () => {
    if (settings.aiConsent) return Promise.resolve(true);
    return new Promise((resolve) => setConsentRequest({ resolve }));
  };

  // Free answers left, as last reported by the server. Null when unknown
  // (subscriber, first run, or the server gate is not enforced).
  const freeRemaining = typeof settings.freeRemaining === 'number' ? settings.freeRemaining : null;
  const showFreeReminder = freeReminderDue({
    entitled,
    freeRemaining,
    status: settings.freeReminder,
  }) && tab === 'home' && flowState.stage === 'compose' && !digestOpen;
  const dismissFreeReminder = () => {
    setSettings((prev) => ({ ...prev, freeReminder: 'dismissed' }));
  };

  const openPaywall = (source) => {
    setPaywallNotice(source === 'free_limit' ? 'freeLimit' : null);
    setPaywallOpen(true);
    markFunnel('paywall_shown', { entry: source });
  };
  const closePaywall = () => {
    setPaywallOpen(false);
    markFunnel('paywall_dismissed');
  };

  // Free answers used up: open the paywall before the parent records or
  // types a story the server would turn away.
  const ensureAccess = () => {
    if (entitled || freeRemaining !== 0) return true;
    openPaywall('free_limit');
    return false;
  };

  // The server said "subscription required" (403).
  const accessDenied = () => {
    if (freeRemaining !== 0) setSettings((prev) => ({ ...prev, freeRemaining: 0 }));
    openPaywall('free_limit');
  };

  const submit = async ({ story, ctx }) => {
    if (!ensureAccess()) return;
    if (!(await ensureConsent())) return;
    setFlowState({ stage: 'thinking', story, ctx, response: null, error: null });
    markFunnel('moment_sent');
    try {
      let response;
      if (hasApiKey()) {
        const result = await getGuidance({ story, ctx, kid: activeKid, history });
        response = normalizeGuidance(result.guidance);
        if (result.freeRemaining !== freeRemaining) {
          setSettings((prev) => ({ ...prev, freeRemaining: result.freeRemaining }));
        }
      } else {
        await new Promise((r) => setTimeout(r, 1800));
        response = normalizeGuidance(demoResponse(i18n.language));
      }
      markFunnel('answer_received');
      setFlowState((s) => ({ ...s, stage: 'response', response }));
    } catch (err) {
      if (err instanceof AccessError) {
        // Subscription required: not an error to show. Back to compose, with
        // the paywall on top.
        setFlowState({ stage: 'compose', story: '', ctx: null, response: null, error: null });
        accessDenied();
        return;
      }
      console.error('OpenAI error:', err);
      setFlowState((s) => ({ ...s, stage: 'response', error: err.message || 'Something went wrong' }));
    }
  };

  // Hardware back: overlays close first, then the flow unwinds, then any
  // non-home tab returns home. Unhandled presses minimize the app (backbutton.js).
  useHardwareBack(() => {
    if (consentRequest) { consentRequest.resolve(false); setConsentRequest(null); return true; }
    if (paywallOpen) { closePaywall(); return true; }
    if (subscriptionOpen) { setSubscriptionOpen(false); return true; }
    if (digestOpen) { setDigestOpen(false); return true; }
    return false;
  }, 100);
  useHardwareBack(() => {
    if (tab !== 'home') { setTab('home'); return true; }
    if (flowState.stage === 'response' || flowState.stage === 'followup') { closeMoment(); return true; }
    if (flowState.stage === 'thinking') return true; // let it finish
    return false;
  }, 40);

  const closeMoment = (feedback = null) => {
    if (flowState.response && !flowState.error) {
      const response = normalizeGuidance(flowState.response);
      const entry = {
        kidId: activeKid?.id,
        title: response.title || 'Moment',
        story: flowState.story,
        where: flowState.ctx?.location,
        mood: flowState.ctx?.mood,
        involved: flowState.ctx?.involved || null,
        urgency: flowState.ctx?.urgency || null,
        situation: response.situation || 'other',
        response,
        when: new Date().toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
        feedback: feedback?.rating || null,
        note: feedback?.note || null,
      };
      setHistory(appendHistory(entry));
      // Only Helped / Really helped count. Close-for-now and the hardware
      // back button pass no rating, so they do not count. A didn't-help
      // rating (worse / same) does not count and does not reset the total:
      // the prompt follows REVIEW_AFTER_POSITIVE positive saves, not a streak.
      // One shot, no retry.
      const rating = typeof feedback?.rating === 'string' ? feedback.rating : null;
      if (rating) markFunnel('moment_rated');
      const positive = rating === 'better' || rating === 'great';
      const reviewUses = (settings.reviewUses || 0) + (positive ? 1 : 0);
      const native = !!(window.Capacitor?.isNativePlatform?.());
      // The hard paywall stays on the free-answer limit, another child, and
      // Settings. The trial offer on this answer is separate and already
      // done by the time the moment closes, so a store review can ask now.
      const shouldAsk = positive && reviewUses >= REVIEW_AFTER_POSITIVE && !settings.askedForReview && native;
      const leaveTrial = settings.trialOffer === 'shown';
      if (leaveTrial) markFunnel('trial_offer_dismissed');
      if (reviewUses !== (settings.reviewUses || 0) || shouldAsk || leaveTrial) {
        setSettings((prev) => ({
          ...prev,
          reviewUses,
          askedForReview: prev.askedForReview || shouldAsk,
          trialOffer: prev.trialOffer === 'shown' ? 'dismissed' : prev.trialOffer,
        }));
      }
      if (shouldAsk) InAppReview.requestReview().catch(() => {});
    }
    setFlowState({ stage: 'compose', story: '', ctx: null, response: null, error: null });
  };


  // A name is optional and can wait until after the first answer. Age and the
  // intake stay on the kid profile.
  const namedChild = firstChildName(firstKidName);
  const addFirstKid = () => {
    if (!namedChild) return;
    const kid = newKid({ ...EMPTY_FORM, name: namedChild }, 0);
    setKids([kid]);
    markFunnel('child_added');
    const claimed = claimUnscopedMoments(history, kid.id);
    if (claimed !== history) setHistory(saveHistory(claimed));
    setActiveKidId(kid.id);
    setFirstKidName('');
  };

  const goFollowup = () => setFlowState((s) => ({ ...s, stage: 'followup' }));

  let content;
  if (tab === 'home') {
    if (flowState.stage === 'thinking') {
      content = <ThinkingScreen/>;
    } else if (flowState.stage === 'response') {
      content = (
        <ResponseScreen
          response={flowState.response}
          error={flowState.error}
          kid={activeKid}
          onFollowup={goFollowup}
          onDone={closeMoment}
          onSituation={(situation) => setFlowState((s) => ({
            ...s,
            response: s.response ? { ...s.response, situation } : s.response,
          }))}
          offer={trialVisible ? (
            <TrialOfferCard onAccept={acceptTrialOffer} onDismiss={dismissTrialOffer}/>
          ) : null}
        />
      );
    } else if (flowState.stage === 'followup') {
      content = <FollowupScreen kid={activeKid} onDone={closeMoment}/>;
    } else if (digestOpen && activeKid) {
      content = (
        <DigestScreen
          kid={activeKid}
          kids={kids}
          history={history}
          settings={settings}
          setSettings={setSettings}
          digestMeta={digestMeta}
          setDigestMeta={setDigestMeta}
          onBack={() => setDigestOpen(false)}
        />
      );
    } else {
      const digest = digestConfig(settings);
      const digestAgg = activeKid
        ? aggregateDigest(history, { kidId: activeKid.id, cadence: digest.cadence })
        : null;
      content = (
        <div data-compose style={{ flex: 1, minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {digest.enabled && activeKid && digestAgg && (
            <div style={{ padding: '8px 20px 0', maxWidth: '100%' }}>
              <DigestBanner
                kidName={activeKid.name}
                cadence={digest.cadence}
                empty={digestAgg.total === 0}
                isNew={digestMeta.lastShownPeriod?.[activeKid.id] !== digestAgg.windowKey}
                onOpen={() => {
                  const noted = noteDigestOpened(digestMeta, activeKid.id, digestAgg.windowKey);
                  if (noted.openedNew) setDigestMeta(noted.meta);
                  setDigestOpen(true);
                }}
              />
            </div>
          )}
          {showFreeReminder ? (
            <div style={{ padding: '6px 20px 0' }}>
              <FreeReminderCard onDismiss={dismissFreeReminder}/>
            </div>
          ) : (!entitled && freeRemaining !== null && freeRemaining > 0 && tab === 'home' && flowState.stage === 'compose' && (
            <div data-free-left style={{
              padding: '8px 20px 0', textAlign: 'center',
              fontFamily: tokens.sans, fontSize: fs(12), color: tokens.ink3,
            }}>{t('free.left', { count: freeRemaining })}</div>
          ))}
          {activeKid && !activeKid.intake && !settings.intakePromptDismissed && history.some((h) => h.kidId === activeKid.id) && (
            // After the first answer: the intake makes the next ones more focused.
            <div data-intake-prompt style={{
              margin: '12px 20px 0', padding: 16, borderRadius: 18,
              background: tokens.primarySoft, border: `1px solid ${tokens.primary}40`,
            }}>
              <div style={{ fontFamily: tokens.sans, fontSize: fs(15), fontWeight: 600, color: tokens.ink }}>
                {t('intake.prompt.title', { name: activeKid.name })}
              </div>
              <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.45, margin: '4px 0 12px' }}>
                {t('intake.prompt.body', { count: INTAKE_QUESTIONS.length })}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <PrimaryButton onClick={() => { setIntakeKidId(activeKid.id); setFirstKidPending(true); setTab('kids'); }} style={{ flex: 1 }}>
                  {t('intake.prompt.cta')}
                </PrimaryButton>
                <button onClick={() => setSettings((prev) => ({ ...prev, intakePromptDismissed: true }))} style={{
                  padding: '14px 16px', borderRadius: 14, background: 'transparent',
                  border: `1px solid ${tokens.line}`, cursor: 'pointer',
                  fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500, color: tokens.ink2,
                }}>{t('insights.notNow')}</button>
              </div>
            </div>
          )}
          {kids.length === 0 && (
            // Name is a shortcut, not a gate. The mic and the suggested
            // questions work without it (App Review 2.1(a): there is a way on).
            <div data-add-kid-first style={{ padding: '6px 20px 0' }}>
              <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.3, marginBottom: 6 }}>{t('kids.addFirstHint')}</div>
              <form onSubmit={(e) => { e.preventDefault(); addFirstKid(); }} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  value={firstKidName} onChange={(e) => setFirstKidName(e.target.value)}
                  placeholder={t('kids.namePlaceholder')}
                  style={{
                    padding: '8px 12px', borderRadius: 10, border: `1px solid ${tokens.line}`,
                    fontFamily: tokens.sans, fontSize: fs(15), outline: 'none',
                    background: tokens.surface, color: tokens.ink, flex: 1, minWidth: 0, boxSizing: 'border-box',
                  }}
                />
                <PrimaryButton disabled={!namedChild} style={{ padding: '8px 14px' }}>{t('firstQuestion.addName')}</PrimaryButton>
              </form>
            </div>
          )}
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <FlowComponent
          key={settings.flow}
          kids={visibleKids}
          activeKid={activeKidId}
          setActiveKid={setActiveKidId}
          onSubmit={submit}
          onAddKid={() => setTab('kids')}
          ensureConsent={ensureConsent}
          ensureAccess={ensureAccess}
          onAccessDenied={accessDenied}
          showSuggestions={showFirstQuestionPrompts({ history, kidId: activeKid?.id })}
        />
          </div>
        </div>
      );
    }
  } else if (tab === 'history') {
    content = <HistoryScreen kids={visibleKids} history={history} activeKid={activeKidId} onFeedback={setEntryFeedback}/>;
  } else if (tab === 'kids') {
    // Adding the very first kid lands the user on the compose screen so the
    // path to a first conversation is obvious (they start on this tab) — but
    // only once the intake questionnaire that opens right after is closed.
    const setKidsAndMaybeStart = (next) => {
      const firstKidAdded = kids.length === 0 && next.length > 0;
      setKids(next);
      if (firstKidAdded) {
        markFunnel('child_added');
        setActiveKidId(next[0].id);
        const claimed = claimUnscopedMoments(history, next[0].id);
        if (claimed !== history) setHistory(saveHistory(claimed));
        setTab('home');
      }
    };
    content = (
      <KidsScreen
        kids={kids} setKids={setKidsAndMaybeStart}
        activeKid={activeKidId} setActiveKid={setActiveKidId}
        history={history}
        entitled={entitled}
        lockedKidCount={lockedKidCount}
        initialIntakeId={intakeKidId}
        onEditingChange={onKidsEditing}
        onIntakeClose={() => { setIntakeKidId(null); if (firstKidPending) { setFirstKidPending(false); setTab('home'); } }}
        onRequestUpgrade={() => openPaywall('add_child')}
      />
    );
  } else {
    if (subscriptionOpen && billing?.entitled) {
      content = (
        <div style={{ padding: '0 0 24px' }}>
          <SubscriptionScreen
            billing={billing}
            fullscreen={fullscreen}
            onBack={() => setSubscriptionOpen(false)}
            onChanged={onBillingChange}
          />
        </div>
      );
    } else {
      content = (
        <SettingsScreen
          settings={settings} setSettings={setSettings} onClearData={onClearData}
          billing={billing} inTrial={inTrial}
          onOpenSubscription={() => setSubscriptionOpen(true)}
          onOpenUpgrade={() => openPaywall('settings')}
        />
      );
    }
  }

  const topBar = (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: fullscreen
        ? `max(${INSET_TOP_MIN}px, calc(env(safe-area-inset-top, 0px) + 36px), calc(var(--shot-sat, 0px) + 36px)) 20px 8px`
        : '58px 20px 8px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{
          width: 28, height: 28, borderRadius: 8,
          background: `radial-gradient(circle at 30% 30%, ${tokens.primary} 0%, ${tokens.primaryInk} 100%)`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: `0 4px 10px ${tokens.primary}40`,
        }}><Icon.Sparkle s={14} c="#fff"/></div>
        <div style={{ fontFamily: tokens.serif, fontSize: fs(19), fontWeight: 600, color: tokens.ink, letterSpacing: -0.3 }}>{t('brand.wordmark')}</div>
      </div>
    </div>
  );

  return (
    <div style={{
      width: '100%', height: '100%', background: tokens.bg,
      position: 'relative', overflow: 'hidden',
      display: 'flex', flexDirection: 'column',
      fontFamily: tokens.sans, color: tokens.ink,
    }}>
      {topBar}
      <div ref={scrollRef} data-kb-scroll style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column' }}>{content}</div>
      <TabBar current={tab} onChange={(next) => { setDigestOpen(false); setIntakeKidId(null); setTab(next); }}/>
      {paywallOpen && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 100, background: tokens.bg }}>
          <PaywallScreen
            fullscreen={fullscreen}
            notice={paywallNotice ? t(`paywall.notice.${paywallNotice}`) : null}
            onClose={closePaywall}
            onStart={closePaywall}
            onPurchased={(next) => { markFunnel('purchase'); onBillingChange(next); setPaywallOpen(false); }}
          />
        </div>
      )}
      {consentRequest && (
        <AIConsentModal
          fullscreen={fullscreen}
          onAgree={() => {
            setSettings({ ...settings, aiConsent: true });
            consentRequest.resolve(true);
            setConsentRequest(null);
          }}
          onDecline={() => {
            consentRequest.resolve(false);
            setConsentRequest(null);
          }}
        />
      )}
    </div>
  );
}

export function App() {
  const [settings, setSettingsState] = useState(() => loadSettings());
  const [kids, setKidsState] = useState(() => loadKids());
  const [history, setHistory] = useState(() => loadHistory());
  const [digestMeta, setDigestMetaState] = useState(() => loadDigestMeta());
  const [phase, setPhase] = useState(settings.onboarded ? 'app' : 'welcome');
  const [billing, setBilling] = useState(() => settings.billing || { entitled: false });
  const [appLinkSeq, setAppLinkSeq] = useState(0);

  // Funnel counts start with installs that onboard on this version. An
  // install that was already past onboarding would report later steps without
  // the earlier ones, so it reports nothing.
  useState(() => initFunnel({ existingInstall: !!settings.onboarded }));

  applyTheme(settings.theme);
  applyFontSize(settings.fontSize);

  const { fullscreen, scale } = useViewport();

  // Accepts a value or an updater. Use the updater after an await, where the
  // `settings` captured by the closure may already be stale.
  const setSettings = (next) => {
    setSettingsState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      saveSettings(value);
      return value;
    });
  };

  const applyBilling = useCallback((next) => {
    setBilling(next);
    setSettingsState((s) => {
      const merged = { ...s, billing: { ...next, syncedAt: Date.now() } };
      saveSettings(merged);
      return merged;
    });
  }, []);

  useEffect(() => {
    if (!billingAvailable()) return;
    let mounted = true;
    initBilling((next) => { if (mounted) applyBilling(next); })
      .then((next) => { if (mounted) applyBilling(next); })
      .catch((err) => console.warn('billing init failed:', err));
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      refreshEntitlement().then((next) => mounted && applyBilling(next)).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', onVisible);
      offUpdate(applyBilling);
    };
  }, [applyBilling]);
  const setDigestMeta = (next) => {
    setDigestMetaState(next);
    saveDigestMeta(next);
  };
  const setKids = (next) => {
    setKidsState(next);
    saveKids(next);
  };
  const setEntryFeedback = (id, patch) => setHistory(updateHistoryEntry(id, patch));
  const { t: tApp, i18n: i18nApp } = useTranslation();
  useEffect(() => {
    setFunnelContext({ lang: i18nApp.language });
    flushFunnel().catch(() => {});
  }, [i18nApp.language]);

  // Universal Links / App Links. Attribution is recorded even during
  // onboarding. Only the launch URL moves the UI; a later appUrlOpen keeps
  // the parent on the screen they are typing on.
  useEffect(() => {
    if (!isNativeApp()) return undefined;
    let remove = () => {};
    let cancelled = false;
    let seenUrl = '';
    let launchRequested = false;
    const open = (url, { navigate }) => {
      try {
        if (!url) return;
        if (url !== seenUrl) {
          seenUrl = url;
          if (!captureAppLink(url)) {
            seenUrl = '';
            return;
          }
        }
        if (navigate && !launchRequested) {
          launchRequested = true;
          setAppLinkSeq((n) => n + 1);
        }
      } catch {
        // A bad URL must not take down the listener. The next link still runs.
      }
    };
    import('@capacitor/app').then(({ App: CapApp }) => {
      if (cancelled) return;
      CapApp.addListener('appUrlOpen', (event) => open(event?.url, { navigate: false })).then((handle) => {
        if (cancelled) handle.remove();
        else remove = () => handle.remove();
      }).catch(() => {});
      CapApp.getLaunchUrl().then((launch) => { if (!cancelled) open(launch?.url, { navigate: true }); }).catch(() => {});
    }).catch(() => {});
    return () => {
      cancelled = true;
      remove();
    };
  }, []);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const onClearData = () => setClearConfirmOpen(true);
  const confirmClearData = () => {
    setClearConfirmOpen(false);
    clearAll();
    cancelDigestNotification();
    const fresh = loadSettings();
    setSettingsState(fresh);
    setKidsState(loadKids());
    setHistory(loadHistory());
    setDigestMetaState(loadDigestMeta());
    setPhase('welcome');
  };

  useHardwareBack(() => {
    if (clearConfirmOpen) { setClearConfirmOpen(false); return true; }
    if (phase === 'onboarding') { setPhase('welcome'); return true; }
    if (phase === 'consent') { finishOnboarding(); return true; } // same as "not now"
    return false;
  }, 80);

  const finishOnboarding = (patch = {}) => {
    setSettings((prev) => ({ ...prev, ...patch, onboarded: true }));
    setPhase('app');
    markFunnel('onboarding_done');
  };

  let inner;
  if (phase === 'welcome') {
    inner = (
      <WelcomeScreen
        onStart={() => setPhase('onboarding')}
        onRestored={(next) => { applyBilling(next); finishOnboarding(); }}
        fullscreen={fullscreen}
      />
    );
  } else if (phase === 'onboarding') {
    // No paywall here. A trial card appears on the first good answer, and the
    // hard paywall waits until the free answers are used up.
    inner = <OnboardingScreen onDone={() => (settings.aiConsent ? finishOnboarding() : setPhase('consent'))} fullscreen={fullscreen}/>;
  } else if (phase === 'consent') {
    inner = (
      <AIConsentModal
        fullscreen={fullscreen}
        onAgree={() => finishOnboarding({ aiConsent: true })}
        // "Not now" shouldn't dead-end onboarding — continue without consent;
        // the first AI-touching action re-asks via ensureConsent.
        onDecline={() => finishOnboarding()}
      />
    );
  } else {
    inner = (
      <MainApp
        settings={settings} setSettings={setSettings}
        kids={kids} setKids={setKids}
        history={history} setHistory={setHistory}
        setEntryFeedback={setEntryFeedback}
        onClearData={onClearData}
        fullscreen={fullscreen}
        billing={billing} onBillingChange={applyBilling}
        digestMeta={digestMeta} setDigestMeta={setDigestMeta}
        appLinkSeq={appLinkSeq}
      />
    );
  }

  const confirmDialog = (
    <ConfirmDialog
      open={clearConfirmOpen}
      danger
      title={tApp('settings.clearConfirmTitle')}
      body={tApp('settings.clearConfirm')}
      confirmLabel={tApp('settings.clearAll')}
      cancelLabel={tApp('common.cancel')}
      onCancel={() => setClearConfirmOpen(false)}
      onConfirm={confirmClearData}
    />
  );

  if (fullscreen) {
    return (
      <div style={{
        position: 'fixed', inset: 0, overflow: 'hidden', background: tokens.bg,
      }}>
        {inner}
        {confirmDialog}
      </div>
    );
  }
  return (
    <div style={{ transform: `scale(${scale})`, transformOrigin: 'center center' }}>
      <IOSDevice width={FRAME_W} height={FRAME_H}>{inner}</IOSDevice>
      {confirmDialog}
    </div>
  );
}
