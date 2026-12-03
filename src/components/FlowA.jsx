import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { Avatar, Card, Chip, ConfirmDialog, GhostButton, LiveWaveform, MicButton, PrimaryButton } from './primitives';
import { isStoryThin } from '../story';
import { LOCATIONS, MOODS, INVOLVED, URGENCY } from '../constants';
import { cancelRecording, consumeRecordingEndReason, setRecordingEndedHandler, startRecording, stopRecording } from '../recorder';
import { nativeIosFromCapacitor, recordingFailureKey, recordingVerdict } from '../recordingGuard';
import { AccessError, transcribeAudio, hasApiKey } from '../openai';
import { kidAgeYears } from '../storage';
import { useHardwareBack } from '../backbutton';
import { EMPTY_MOMENT_CONTEXT, SUGGESTED_QUESTIONS } from '../conversion';

function useScreenTier() {
  const read = () => {
    const h = window.innerHeight;
    if (h <= 700) return 'short';
    if (h <= 880) return 'compact';
    return 'regular';
  };
  const [tier, setTier] = useState(read);
  useEffect(() => {
    const onResize = () => setTier(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return tier;
}

function kidYearsKey(kid) {
  if (kid?.gender === 'girl') return 'flowA.kidYearsGirl';
  if (kid?.gender === 'boy') return 'flowA.kidYearsBoy';
  return 'flowA.kidYears';
}

export function FlowA({ kids, activeKid, setActiveKid, onSubmit, onAddKid, ensureConsent, ensureAccess, onAccessDenied, showSuggestions = false, header = null }) {
  const { t } = useTranslation();
  const tier = useScreenTier();
  const tight = tier !== 'regular';
  const [stage, setStage] = useState('idle');
  const [elapsed, setElapsed] = useState(0);
  const [story, setStory] = useState('');
  const [ctx, setCtx] = useState({ location: null, mood: null, involved: null, urgency: null });
  const [step, setStep] = useState(0);
  const [recError, setRecError] = useState('');
  const [thinNudgeOpen, setThinNudgeOpen] = useState(false);
  const timerRef = useRef(null);
  const scrollRef = useRef(null);
  const spacerRef = useRef(null);
  // True from press until release/cancel. Stop can arrive before getUserMedia
  // resolves; without this the recorder would start and never stop.
  const holdingRef = useRef(false);

  useEffect(() => {
    if (stage === 'recording') {
      const start = Date.now();
      timerRef.current = setInterval(() => setElapsed((Date.now() - start) / 1000), 100);
    } else {
      clearInterval(timerRef.current);
    }
    return () => clearInterval(timerRef.current);
  }, [stage]);

  useEffect(() => () => cancelRecording(), []);

  // Hardware back steps backwards through the flow instead of leaving the app.
  // The typed story is kept — only "start over" discards it.
  useHardwareBack(() => {
    if (stage === 'recording' || stage === 'transcribing') return true; // don't interrupt
    if (stage === 'context') {
      if (step > 0) setStep(step - 1);
      else setStage('recorded');
      return true;
    }
    if (stage === 'recorded') { setStage('idle'); return true; }
    return false;
  }, 60);

  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  const handleMicStart = async () => {
    if (holdingRef.current || stage === 'recording' || stage === 'transcribing') return;
    holdingRef.current = true;
    setRecError('');
    // Free answers used up: the paywall opens instead of recording a story
    // the server would turn away.
    if (ensureAccess && !ensureAccess()) { holdingRef.current = false; return; }
    // Consent gates recording itself — voice is transcribed by OpenAI, so it
    // must never start without the user's OK.
    if (ensureConsent && !(await ensureConsent())) {
      holdingRef.current = false;
      setRecError(t('flowA.errors.consentNeeded'));
      return;
    }
    if (!holdingRef.current) return;
    try {
      await startRecording();
      if (!holdingRef.current) { cancelRecording(); return; }
      setStage('recording');
    } catch (err) {
      holdingRef.current = false;
      console.error('mic start failed:', err);
      setRecError(err.name === 'NotAllowedError' ? t('flowA.errors.micPermission') : t('flowA.errors.micFailed'));
      setStage('idle');
    }
  };

  const handleMicCancel = () => {
    // A cancelled touch is an aborted gesture, not a finished story. Drop the
    // audio. A release (pointerup) still goes through handleMicStop and sends.
    holdingRef.current = false;
    cancelRecording();
    if (stage === 'recording') setStage('idle');
  };

  const handleMicStop = async () => {
    const ended = consumeRecordingEndReason();
    const failedToRecord = ended?.code === 'FAILED_TO_RECORD';
    const systemEnded = ended != null && !failedToRecord;
    holdingRef.current = false;
    if (stage !== 'recording') return;
    if (elapsed < 0.4) {
      cancelRecording();
      setRecError(t('flowA.errors.tooShort')); // a tap, not a hold: say so instead of doing nothing
      setStage('idle');
      return;
    }
    setStage('transcribing');
    try {
      const blob = await stopRecording();
      const verdict = recordingVerdict({
        byteLength: blob?.size ?? 0,
        heldMs: elapsed * 1000,
        durationMs: blob?.durationMs,
      });
      const failureKey = recordingFailureKey(verdict, nativeIosFromCapacitor(), { systemEnded, failedToRecord });
      if (failureKey) {
        setRecError(t(failureKey));
        setStage('idle');
        return;
      }
      if (!hasApiKey()) {
        setStory('(demo) imagine a story you would have spoken.');
        setStage('recorded');
        return;
      }
      const txt = (await transcribeAudio(blob)).trim();
      setStory(txt);
      if (!txt) setRecError(t('flowA.errors.couldNotHear'));
      setStage('recorded');
    } catch (err) {
      if (err instanceof AccessError) {
        // Subscription required: the paywall opens; nothing to show as an error.
        setStage('idle');
        onAccessDenied?.();
        return;
      }
      console.error('transcribe failed:', err);
      // Raw server/network errors go to the console, not the user.
      setRecError(err.friendly ? err.message : t('flowA.errors.transcriptionFailed'));
      setStage('recorded');
    }
  };

  const stopRef = useRef(handleMicStop);
  stopRef.current = handleMicStop;
  useEffect(() => {
    setRecordingEndedHandler(() => { stopRef.current?.(); });
    return () => setRecordingEndedHandler(null);
  }, []);

  // The fold sits on a block boundary. A few pixels of the next card
  // would otherwise cut a line in half above the pinned prompt.
  useLayoutEffect(() => {
    const pane = scrollRef.current;
    const spacer = spacerRef.current;
    if (!pane || !spacer) return;
    const snap = () => {
      const current = parseFloat(spacer.style.height) || 0;
      const rect = pane.getBoundingClientRect();
      const bottom = rect.bottom + current;
      let peek = 0;
      for (const child of pane.children) {
        const r = child.getBoundingClientRect();
        if (r.bottom <= bottom + 0.5) continue;
        if (r.top >= bottom - 0.5) break;
        if (r.top > rect.top + 8) peek = bottom - r.top;
        break;
      }
      const next = peek > 0 ? Math.ceil(peek) : 0;
      if (Math.abs(next - current) > 0.5) spacer.style.height = `${next}px`;
    };
    snap();
    const observer = new ResizeObserver(snap);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [stage, tier, showSuggestions, kids.length]);

  if (stage === 'idle' || stage === 'recording' || stage === 'transcribing') {
    const h = new Date().getHours();
    const greeting = h < 12 ? t('flowA.greeting.morning') : h < 18 ? t('flowA.greeting.afternoon') : t('flowA.greeting.evening');
    const activeKidObj = kids.find((k) => k.id === activeKid) || kids[0];
    // The column is exactly the space above the tab bar. Everything above
    // the mic scrolls inside it, so a line is never clipped to fit. The
    // mic and the type link stay pinned at the bottom of that space.
    const promptFirst = showSuggestions && stage === 'idle';
    const micSize = tier === 'short' ? 72 : tier === 'compact' ? 96 : 128;
    return (
      <div style={{
        height: '100%',
        minHeight: 0,
        padding: '0 22px 8px',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}>
        <div ref={scrollRef} data-compose-scroll style={{ flex: 1, minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: '4px 0 8px' }}>
        <div style={{ marginBottom: promptFirst || tight ? 6 : 12 }}>
          <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink3, fontWeight: 500 }}>{greeting}</div>
          <div style={{ fontFamily: tokens.serif, fontSize: fs(22), fontWeight: 500, color: tokens.ink, marginTop: 2, letterSpacing: -0.2 }}>
            {activeKidObj
              ? <>{t('flowA.headlineWithKidPrefix')}<span style={{ fontStyle: 'italic', color: activeKidObj.color }}>{activeKidObj.name}</span>{t('flowA.headlineWithKidSuffix')}</>
              : t('flowA.headlineGeneric')}
          </div>
        </div>

        {kids.length > 0 && (
          <div style={{ marginBottom: tight ? 10 : 18 }}>
            <div style={{
              fontFamily: tokens.sans, fontSize: fs(11), fontWeight: 700,
              color: tokens.ink3, letterSpacing: 0.8, textTransform: 'uppercase',
              marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6,
            }}>
              <span style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                width: 16, height: 16, borderRadius: 16,
                background: tokens.ink, color: '#fff',
                fontFamily: tokens.sans, fontSize: fs(10), fontWeight: 700,
              }}>1</span>
              {t('flowA.step1Label')}
            </div>
            {kids.length <= 2 ? (
              <div style={{ display: 'flex', gap: 8 }}>
                {kids.map((k) => {
                  const active = k.id === activeKid;
                  return (
                    <button key={k.id} onClick={() => setActiveKid(k.id)} style={{
                      flex: 1, padding: '12px 14px', borderRadius: 16,
                      background: active ? tokens.surface : 'transparent',
                      border: `2px solid ${active ? k.color : tokens.line}`,
                      cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: 10,
                      transition: 'all .15s',
                    }}>
                      <Avatar kid={k} size={36}/>
                      <div style={{ textAlign: 'start', flex: 1 }}>
                        <div style={{ fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600, color: tokens.ink, lineHeight: 1.2 }}>{k.name}</div>
                        {!!kidAgeYears(k) && <div style={{ fontFamily: tokens.sans, fontSize: fs(11), color: tokens.ink3, marginTop: 1 }}>{t(kidYearsKey(k), { age: kidAgeYears(k) })}</div>}
                      </div>
                      {active && (
                        <div style={{
                          width: 18, height: 18, borderRadius: 18, background: k.color,
                          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                        }}>
                          <Icon.Check s={11} c="#fff"/>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{
                display: 'flex', gap: 12, overflowX: 'auto', overflowY: 'hidden',
                padding: '4px 2px 8px', margin: '0 -22px',
                paddingLeft: 22, paddingRight: 22,
                scrollbarWidth: 'none',
              }}>
                {kids.map((k) => {
                  const active = k.id === activeKid;
                  return (
                    <button key={k.id} onClick={() => setActiveKid(k.id)} style={{
                      background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                      flexShrink: 0, width: 62,
                    }}>
                      <div style={{
                        position: 'relative',
                        padding: active ? 2 : 0,
                        borderRadius: 60,
                        background: active ? k.color : 'transparent',
                        transition: 'all .15s',
                      }}>
                        <div style={{
                          padding: active ? 2 : 4,
                          borderRadius: 60,
                          background: tokens.bg,
                        }}>
                          <Avatar kid={k} size={active ? 48 : 44}/>
                        </div>
                        {active && (
                          <div style={{
                            position: 'absolute', bottom: -2, insetInlineEnd: -2,
                            width: 18, height: 18, borderRadius: 18, background: k.color,
                            border: `2px solid ${tokens.bg}`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                          }}>
                            <Icon.Check s={10} c="#fff"/>
                          </div>
                        )}
                      </div>
                      <div style={{
                        fontFamily: tokens.sans, fontSize: fs(12),
                        fontWeight: active ? 700 : 500,
                        color: active ? tokens.ink : tokens.ink2,
                        lineHeight: 1.2, marginTop: 2,
                      }}>{k.name}</div>
                      {!!kidAgeYears(k) && (
                        <div style={{ fontFamily: tokens.sans, fontSize: fs(10), color: tokens.ink3, lineHeight: 1, marginTop: -2 }}>{t('flowA.kidYearsShort', { age: kidAgeYears(k) })}</div>
                      )}
                    </button>
                  );
                })}
                {onAddKid && (
                  <button onClick={onAddKid} style={{
                    background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                    flexShrink: 0, width: 62,
                  }}>
                    <div style={{
                      width: 52, height: 52, borderRadius: 52, marginTop: 4,
                      border: `1.5px dashed ${tokens.line}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: tokens.ink3,
                    }}>
                      <Icon.Plus s={18} c={tokens.ink3}/>
                    </div>
                    <div style={{
                      fontFamily: tokens.sans, fontSize: fs(12), fontWeight: 500,
                      color: tokens.ink3, lineHeight: 1.2, marginTop: 2,
                    }}>{t('flowA.addLabel')}</div>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {promptFirst && (
          <div data-suggested-questions style={{ marginBottom: 8 }}>
            <div style={{ fontFamily: tokens.sans, fontSize: fs(15), fontWeight: 600, color: tokens.ink, letterSpacing: -0.2 }}>
              {t('firstQuestion.title')}
            </div>
            <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2, lineHeight: 1.35, margin: '2px 0 8px' }}>
              {t('firstQuestion.body')}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {SUGGESTED_QUESTIONS.map((question) => (
                <Chip
                  key={question.id}
                  dense
                  onClick={() => onSubmit({ story: t(question.storyKey), ctx: { ...EMPTY_MOMENT_CONTEXT } })}
                >
                  {t(question.labelKey)}
                </Chip>
              ))}
            </div>
          </div>
        )}

        {header}
        </div>

        {!promptFirst && <div data-prompt-card style={{ flexShrink: 0 }}>
        <Card style={{
          marginBottom: 8,
          background: stage === 'recording' ? tokens.primarySoft : tokens.surface,
          borderColor: stage === 'recording' ? 'transparent' : tokens.line,
          transition: 'all .3s',
        }}>
          <div style={{
            fontFamily: tokens.sans, fontSize: fs(11), fontWeight: 700,
            color: stage === 'recording' ? tokens.primaryInk : tokens.ink3,
            letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8,
            display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 16, height: 16, borderRadius: 16,
              background: stage === 'recording' ? tokens.primary : tokens.ink,
              color: '#fff',
              fontFamily: tokens.sans, fontSize: fs(10), fontWeight: 700,
            }}>2</span>
            {stage === 'recording' ? t('flowA.step2Listening') : stage === 'transcribing' ? t('flowA.step2Transcribing') : t('flowA.step2HoldToSpeak')}
          </div>
          <div style={{ fontFamily: tokens.serif, fontSize: fs(19), lineHeight: 1.4, color: tokens.ink, letterSpacing: -0.1 }}>
            {stage === 'recording'
              ? t('flowA.promptRecording')
              : stage === 'transcribing'
                ? t('flowA.promptTranscribing')
                : t('flowA.promptIdle')}
          </div>
          {tier === 'regular' && (
            <div style={{ marginTop: tight ? 8 : 14, height: tight ? 40 : 56 }}>
              <LiveWaveform active={stage === 'recording'} bars={32}/>
            </div>
          )}
          {stage === 'recording' && (
            <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ width: 8, height: 8, borderRadius: 8, background: tokens.danger, animation: 'pg-pulse 1s infinite' }}/>
              <div style={{ fontFamily: tokens.mono, fontSize: fs(13), color: tokens.ink2, fontWeight: 500 }}>{fmt(elapsed)}</div>
            </div>
          )}
          {recError && (
            <div style={{ marginTop: 10, fontFamily: tokens.sans, fontSize: fs(12), color: tokens.danger }}>{recError}</div>
          )}
        </Card>
        </div>}
        <div ref={spacerRef} data-fold-spacer style={{ flexShrink: 0, height: 0 }}/>

        <div data-mic-block style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: 4 }}>
          <MicButton
            recording={stage === 'recording'}
            onStart={handleMicStart}
            onStop={handleMicStop}
            onCancel={handleMicCancel}
            size={micSize}
            disabled={stage === 'transcribing'}
          />
          <div style={{ marginTop: promptFirst ? 4 : tight ? 8 : 16, fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink3, fontWeight: 500 }}>
            {stage === 'recording' ? t('flowA.releaseWhenDone') : stage === 'transcribing' ? t('common.working') : t('flowA.pressAndHold')}
          </div>
          <button data-type-link onClick={() => { if (!ensureAccess || ensureAccess()) setStage('recorded'); }} disabled={stage === 'transcribing'} style={{
            marginTop: promptFirst ? 2 : tight ? 6 : 14, background: 'transparent', border: 'none',
            cursor: stage === 'transcribing' ? 'not-allowed' : 'pointer',
            fontFamily: tokens.sans, fontSize: fs(13), color: tokens.primary, fontWeight: 600,
            opacity: stage === 'transcribing' ? 0.5 : 1,
          }}>
            {t('flowA.orTypeItOut')}
          </button>
        </div>
      </div>
    );
  }

  if (stage === 'recorded') {
    return (
      <div style={{ padding: '14px 22px 24px' }}>
        {header}
        <div style={{
          fontFamily: tokens.sans, fontSize: fs(12), fontWeight: 600,
          color: tokens.ink3, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 10,
        }}>{t('flowA.yourStory')}</div>
        <div style={{
          fontFamily: tokens.serif, fontSize: fs(26), lineHeight: 1.2, color: tokens.ink,
          letterSpacing: -0.3, marginBottom: 18,
        }}>{t('flowA.tellWhatHappened')}</div>

        {recError && (
          <div style={{
            marginBottom: 12, padding: '10px 12px', borderRadius: 12,
            background: `${tokens.danger}14`, border: `1px solid ${tokens.danger}40`,
            fontFamily: tokens.sans, fontSize: fs(13), color: tokens.danger, lineHeight: 1.4,
          }}>{recError}</div>
        )}

        <textarea
          autoFocus value={story} onChange={(e) => setStory(e.target.value)}
          placeholder={t('flowA.storyPlaceholder')}
          style={{
            width: '100%', minHeight: 180, padding: 16, borderRadius: 16,
            background: tokens.surface, border: `1px solid ${tokens.line}`,
            fontFamily: tokens.sans, fontSize: fs(15), color: tokens.ink, lineHeight: 1.5,
            resize: 'none', outline: 'none', boxSizing: 'border-box', marginBottom: 16,
          }}
        />

        <div style={{ display: 'flex', gap: 10 }}>
          <GhostButton onClick={() => { setStage('idle'); setElapsed(0); setStory(''); setRecError(''); }} style={{ flex: 1, justifyContent: 'center' }}>
            {t('common.startOver')}
          </GhostButton>
          <GhostButton
            onClick={() => { if (story.trim()) setStage('context'); }}
            style={{ flex: 1, justifyContent: 'center', opacity: story.trim() ? 1 : 0.45 }}
          >
            {t('flowA.context.addDetails')}
          </GhostButton>
        </div>
        <PrimaryButton
          onClick={() => (isStoryThin(story) ? setThinNudgeOpen(true) : onSubmit({ story, ctx }))}
          disabled={!story.trim()} full style={{ marginTop: 10 }}
        >
          {t('flowA.context.getGuidance')} <Icon.ArrowRight s={16} c={story.trim() ? '#fff' : tokens.ink3}/>
        </PrimaryButton>

        <ConfirmDialog
          open={thinNudgeOpen}
          title={t('thinStory.title')}
          body={t('thinStory.body')}
          confirmLabel={t('thinStory.continueAnyway')}
          cancelLabel={t('thinStory.addMore')}
          onConfirm={() => { setThinNudgeOpen(false); onSubmit({ story, ctx }); }}
          onCancel={() => setThinNudgeOpen(false)}
        />
      </div>
    );
  }

  if (stage === 'context') {
    const steps = [
      { key: 'location', q: t('flowA.context.whereDidItHappen'), options: LOCATIONS, render: (o, active, set) => (
        <Chip key={o.id} active={active} onClick={set} style={{ padding: '14px 18px', fontSize: fs(15) }}>
          {t(o.labelKey)} <span style={{ color: active ? 'rgba(255,255,255,0.7)' : tokens.ink3, fontSize: fs(12), marginInlineStart: 4 }}>{t(o.hintKey)}</span>
        </Chip>
      )},
      { key: 'mood', q: t('flowA.context.howWereTheyFeeling'), options: MOODS, render: (o, active, set) => (
        <Chip key={o.id} active={active} onClick={set} style={{ padding: '14px 18px', fontSize: fs(15) }}>
          <span style={{ fontSize: fs(16), marginInlineEnd: 2 }}>{o.glyph}</span>{t(o.labelKey)}
        </Chip>
      )},
      { key: 'involved', q: t('flowA.context.whoElseWasThere'), options: INVOLVED, render: (o, active, set) => (
        <Chip key={o.id} active={active} onClick={set} style={{ padding: '14px 18px', fontSize: fs(15) }}>{t(o.labelKey)}</Chip>
      )},
      { key: 'urgency', q: t('flowA.context.howUrgent'), options: URGENCY, render: (o, active, set) => (
        <Chip key={o.id} active={active} onClick={set} dot={o.dot} style={{ padding: '14px 18px', fontSize: fs(15) }}>
          {t(o.labelKey)} <span style={{ color: active ? 'rgba(255,255,255,0.7)' : tokens.ink3, fontSize: fs(12), marginInlineStart: 4 }}>{t(o.descKey)}</span>
        </Chip>
      )},
    ];
    const s = steps[step];
    const val = ctx[s.key];
    const canNext = !!val;

    return (
      <div style={{ padding: '14px 22px 24px' }}>
        {header}
        <div style={{ display: 'flex', gap: 4, marginBottom: 22 }}>
          {steps.map((_, i) => (
            <div key={i} style={{
              flex: 1, height: 3, borderRadius: 3,
              background: i <= step ? tokens.primary : tokens.line, transition: 'all .3s',
            }}/>
          ))}
        </div>
        <div style={{
          fontFamily: tokens.sans, fontSize: fs(12), fontWeight: 600,
          color: tokens.ink3, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 6,
        }}>{t('flowA.context.stepOf', { step: step + 1, total: steps.length })}</div>
        <div style={{
          fontFamily: tokens.serif, fontSize: fs(26), lineHeight: 1.2, color: tokens.ink,
          letterSpacing: -0.3, marginBottom: 22,
        }}>{s.q}</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 24 }}>
          {s.options.map((o) => s.render(o, val === o.id, () => setCtx({ ...ctx, [s.key]: o.id })))}
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {step > 0 && <GhostButton onClick={() => setStep(step - 1)} style={{ justifyContent: 'center' }}><Icon.Back s={16}/></GhostButton>}
          <PrimaryButton
            disabled={!canNext}
            onClick={() => {
              if (step < steps.length - 1) setStep(step + 1);
              else onSubmit({ story, ctx });
            }}
            style={{ flex: 1 }}
          >
            {step < steps.length - 1 ? t('common.next') : t('flowA.context.getGuidance')} <Icon.ArrowRight s={16} c={canNext ? '#fff' : tokens.ink3}/>
          </PrimaryButton>
        </div>
        <button data-skip-details type="button" onClick={() => onSubmit({ story, ctx })} style={{
          marginTop: 12, width: '100%', padding: 10, background: 'transparent', border: 'none',
          cursor: 'pointer', fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 600,
          color: tokens.primary,
        }}>
          {t('flowA.context.skipDetails')}
        </button>
      </div>
    );
  }

  return null;
}
