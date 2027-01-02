import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tokens, fs } from '../theme';
import { Icon } from './Icons';
import { Chip, PrimaryButton } from './primitives';
import { useQuestionnaire } from '../questionnaire/useQuestionnaire';
import { listScreens, pickText, scaleFor } from '../questionnaire/validate.js';
import { normalizeIntake, pendingNewQuestions } from '../questionnaire/answers.js';

// Chip questions store an array of option ids in `answers[qid]`; the "Other"
// chip reveals a short field kept in `other[qid]`; text questions store a
// string in `text[qid]`; scale questions store the chosen value as ["3"].
// The questions come from the questionnaire JSON (remote, cached or bundled).
//
// `mode="update"` shows only the questions added since this parent last
// answered, and merges them into the saved answers.
export function KidIntake({ kidName, initial, onSave, onCancel, mode = 'full' }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const doc = useQuestionnaire();
  const base = useMemo(() => normalizeIntake(initial), [initial]);
  const screens = useMemo(() => {
    if (mode === 'update') {
      const ids = new Set(pendingNewQuestions(doc, { ...base, updatePromptDismissedVersion: undefined }).map((q) => q.id));
      const only = listScreens(doc, { only: ids });
      if (only.length) return only;
    }
    return listScreens(doc);
  }, [doc, base, mode]);

  const [i, setI] = useState(0);
  const [done, setDone] = useState(false);
  const [state, setState] = useState(base);

  const index = Math.min(i, screens.length - 1);
  const screen = screens[index];
  const last = index === screens.length - 1;
  const tx = (text, vars) => {
    let s = pickText(text, lang);
    if (vars?.name != null) s = s.split('{{name}}').join(vars.name);
    return s;
  };

  const toggle = (q, o) => {
    const picked = state.answers[q.id] || [];
    const on = picked.includes(o.id);
    const max = q.type === 'single' ? 1 : (q.max || 1);
    const next = on ? picked.filter((x) => x !== o.id)
      : max === 1 ? [o.id]
      : picked.length >= max ? picked
      : [...picked, o.id];
    setState((s) => ({ ...s, answers: { ...s.answers, [q.id]: next } }));
  };
  // Selecting a value never clears it, also when it is already selected.
  const setScale = (q, value) => setState((s) => ({ ...s, answers: { ...s.answers, [q.id]: [String(value)] } }));
  const clearScale = (q, event) => {
    const group = event.currentTarget.parentElement?.querySelector('[role="radiogroup"]');
    setState((s) => ({ ...s, answers: { ...s.answers, [q.id]: [] } }));
    group?.querySelector('[role="radio"]')?.focus();
  };
  const setOther = (q, v) => setState((s) => ({ ...s, other: { ...s.other, [q.id]: v } }));
  const setText = (q, v) => setState((s) => ({ ...s, text: { ...s.text, [q.id]: v } }));

  const answered = (q) => (q.type === 'text' ? !!state.text[q.id]?.trim() : (state.answers[q.id] || []).length > 0);
  const requiredMissing = screen.questions.some((q) => q.required && !answered(q));
  const anyAnswered = screen.questions.some(answered);
  const showSkip = !screen.questions.some((q) => q.required) && !anyAnswered;

  const advance = () => {
    if (last) {
      onSave({ ...state, completedAt: state.completedAt || Date.now(), questionnaireVersion: doc.version, updatePromptDismissedVersion: undefined });
      setDone(true);
    } else {
      setI(index + 1);
    }
  };
  const back = () => (index === 0 ? onCancel() : setI(index - 1));

  const inputStyle = {
    padding: 12, borderRadius: 10, border: `1px solid ${tokens.line}`,
    fontFamily: tokens.sans, fontSize: fs(15), outline: 'none',
    background: tokens.surface, color: tokens.ink, width: '100%', boxSizing: 'border-box',
  };
  const titleStyle = {
    fontFamily: tokens.serif, fontSize: fs(24), lineHeight: 1.25, color: tokens.ink,
    letterSpacing: -0.3, fontWeight: 500, marginBottom: 6,
  };

  if (done) {
    return (
      <div style={{ padding: '60px 24px', textAlign: 'center' }}>
        <div style={{
          width: 56, height: 56, borderRadius: 56, margin: '0 auto 18px',
          background: tokens.primary, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Icon.Check s={26} c="#fff"/>
        </div>
        <div style={{
          fontFamily: tokens.serif, fontSize: fs(22), lineHeight: 1.3, color: tokens.ink,
          letterSpacing: -0.3, fontWeight: 500, marginBottom: 22,
        }}>{t('intake.thanks')}</div>
        <PrimaryButton onClick={onCancel}>{t('common.done')}</PrimaryButton>
      </div>
    );
  }

  const renderScale = (q, section, { compact = false } = {}) => {
    const scale = scaleFor(q, section);
    const values = [];
    for (let v = scale.min; v <= scale.max; v++) values.push(v);
    const minLabel = tx(scale.minLabel);
    const maxLabel = tx(scale.maxLabel);
    const picked = (state.answers[q.id] || [])[0];
    const hasSelection = Number(picked) >= scale.min && Number(picked) <= scale.max && String(Number(picked)) === picked;
    const tabbable = hasSelection ? Number(picked) : scale.min;
    const title = tx(q.title, { name: kidName });

    // ARIA radio group: arrows move and select, wrapping at the ends.
    // Horizontal arrows follow the reading direction.
    const onKeyDown = (e, v) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        setScale(q, v);
        return;
      }
      const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
      const at = values.indexOf(v);
      let next = null;
      switch (e.key) {
        case 'ArrowRight': next = at + (rtl ? -1 : 1); break;
        case 'ArrowLeft': next = at + (rtl ? 1 : -1); break;
        case 'ArrowDown': next = at + 1; break;
        case 'ArrowUp': next = at - 1; break;
        case 'Home': next = 0; break;
        case 'End': next = values.length - 1; break;
        default: return;
      }
      e.preventDefault();
      next = (next + values.length) % values.length;
      setScale(q, values[next]);
      e.currentTarget.parentElement?.querySelectorAll('[role="radio"]')[next]?.focus();
    };
    return (
      <div>
      <div role="radiogroup" aria-label={title} data-scale={q.id}>
        <div style={{ display: 'flex', gap: 8 }}>
          {values.map((v) => {
            const on = picked === String(v);
            return (
              <button
                key={v} type="button" role="radio" aria-checked={on}
                className="kidsit-scale-option" tabIndex={v === tabbable ? 0 : -1}
                onKeyDown={(e) => onKeyDown(e, v)}
                onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Spacebar') e.preventDefault(); }}
                aria-label={`${v}${v === scale.min ? ` – ${minLabel}` : v === scale.max ? ` – ${maxLabel}` : ''}`}
                onClick={() => setScale(q, v)}
                style={{
                  flex: 1, minWidth: 0, minHeight: compact ? 48 : 56, borderRadius: 14, cursor: 'pointer',
                  background: on ? tokens.primary : tokens.surface,
                  color: on ? '#fff' : tokens.ink,
                  border: `1.5px solid ${on ? tokens.primary : tokens.line}`,
                  boxShadow: on ? `0 0 0 3px ${tokens.primarySoft}` : 'none',
                  fontFamily: tokens.sans, fontSize: fs(compact ? 16 : 18), fontWeight: 600,
                  transition: 'background .15s, border-color .15s, color .15s, box-shadow .15s', padding: 0,
                  '--scale-focus': tokens.ink,
                }}
              >{v}</button>
            );
          })}
        </div>
        <div style={{
          display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 6,
          fontFamily: tokens.sans, fontSize: fs(12), color: tokens.ink3, lineHeight: 1.35,
        }}>
          <span style={{ flex: 1, textAlign: 'start' }}>{scale.min} · {minLabel}</span>
          <span style={{ flex: 1, textAlign: 'end' }}>{scale.max} · {maxLabel}</span>
        </div>
      </div>
      {!q.required && hasSelection && (
        <button
          type="button" className="kidsit-scale-option" data-scale-clear={q.id}
          aria-label={t('intake.clearAnswer') + ' – ' + title}
          onClick={(e) => clearScale(q, e)}
          style={{
            marginTop: 4, minHeight: 44, padding: '8px 4px', background: 'transparent',
            border: 'none', borderRadius: 8, cursor: 'pointer', textDecoration: 'underline',
            fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink2,
            '--scale-focus': tokens.ink,
          }}
        >{t('intake.clearAnswer')}</button>
      )}
      </div>
    );
  };

  const renderQuestion = (q) => {
    const picked = state.answers[q.id] || [];
    const otherOption = q.options?.find((o) => o.other);
    const otherPicked = otherOption && picked.includes(otherOption.id);
    const max = q.type === 'single' ? 1 : (q.max || 1);
    return (
      <>
        {q.type === 'text' ? (
          <textarea
            rows={4} value={state.text[q.id] || ''} onChange={(e) => setText(q, e.target.value)}
            placeholder={tx(q.placeholder)}
            style={{ ...inputStyle, resize: 'none', lineHeight: 1.45 }}
          />
        ) : q.type === 'scale' ? renderScale(q, screen.section) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {q.options.map((o) => {
              const on = picked.includes(o.id);
              const full = !on && max > 1 && picked.length >= max;
              return (
                <Chip key={o.id} active={on} onClick={() => toggle(q, o)} style={{ minHeight: 44, ...(full ? { opacity: 0.4 } : {}) }}>
                  {tx(o.text)}
                </Chip>
              );
            })}
          </div>
        )}
        {otherPicked && (
          <input
            autoFocus inputMode={otherOption.numeric ? 'numeric' : 'text'}
            value={state.other[q.id] || ''} onChange={(e) => setOther(q, e.target.value)}
            placeholder={tx(q.otherPlaceholder)}
            style={{ ...inputStyle, marginTop: 12 }}
          />
        )}
      </>
    );
  };

  const q = screen.questions[0];
  const section = screen.section;
  const group = screen.kind === 'group';
  const max = q.type === 'single' ? 1 : (q.max || 1);

  return (
    <div style={{ padding: '14px 20px 140px' }} data-intake-screen={group ? section.id : q.id}>
      <style>{`
        button.kidsit-scale-option:focus-visible {
          outline: 3px solid var(--scale-focus, currentColor);
          outline-offset: 3px;
        }
        `}</style>
      <div style={{ display: 'flex', gap: 5, marginBottom: 18 }}>
        {screens.map((_, j) => (
          <div key={j} style={{
            height: 4, flex: 1, borderRadius: 4,
            background: j <= index ? tokens.primary : tokens.line, transition: 'all .25s',
          }}/>
        ))}
      </div>

      <div style={{
        fontFamily: tokens.sans, fontSize: fs(11), fontWeight: 700, color: tokens.ink3,
        letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8,
      }}>{mode === 'update' ? t('intake.update.eyebrow') : tx(section.title) || t('intake.title')} · {t('intake.step', { current: index + 1, total: screens.length })}</div>

      {group ? (
        <>
          <div style={titleStyle}>{tx(section.title)}</div>
          {section.instruction && (
            <div style={{ fontFamily: tokens.sans, fontSize: fs(14), color: tokens.ink2, lineHeight: 1.45, marginBottom: 4 }}>
              {tx(section.instruction)}
            </div>
          )}
          <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink3, marginBottom: 18 }}>
            {t('intake.optional')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {screen.questions.map((st) => (
              <div key={st.id} data-statement={st.id}>
                <div style={{
                  fontFamily: tokens.sans, fontSize: fs(15), lineHeight: 1.45, color: tokens.ink,
                  fontWeight: 500, marginBottom: 10,
                }}>{tx(st.title, { name: kidName })}</div>
                {renderScale(st, section, { compact: true })}
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div style={titleStyle}>{tx(q.title, { name: kidName })}</div>
          <div style={{ fontFamily: tokens.sans, fontSize: fs(13), color: tokens.ink3, marginBottom: 16 }}>
            {q.type === 'multi' && max > 1 ? t('intake.selectUpTo', { count: max }) : q.required ? '' : t('intake.optional')}
          </div>
          {renderQuestion(q)}
        </>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
        <button onClick={back} style={{
          padding: '14px 16px', borderRadius: 14, background: 'transparent',
          border: `1px solid ${tokens.line}`, cursor: 'pointer',
          fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500, color: tokens.ink2,
        }}>{t('common.back')}</button>
        {showSkip && (
          <button onClick={advance} style={{
            padding: '14px 16px', borderRadius: 14, background: 'transparent',
            border: 'none', cursor: 'pointer',
            fontFamily: tokens.sans, fontSize: fs(14), fontWeight: 500, color: tokens.ink3,
          }}>{t('common.skip')}</button>
        )}
        <PrimaryButton onClick={advance} disabled={requiredMissing} style={{ flex: 1 }}>
          {last ? t('intake.finish') : t('common.continue')}
        </PrimaryButton>
      </div>
    </div>
  );
}
