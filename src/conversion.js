// Pure decisions for the path from onboarding to a first answer.
// The server already treats a missing child, age, and context as
// "unspecified", so none of those fields have to block the first question.

export const SUGGESTED_QUESTIONS = Object.freeze([
  { id: 'store', labelKey: 'firstQuestion.suggestions.store.label', storyKey: 'firstQuestion.suggestions.store.story' },
  { id: 'bedtime', labelKey: 'firstQuestion.suggestions.bedtime.label', storyKey: 'firstQuestion.suggestions.bedtime.story' },
  { id: 'hitting', labelKey: 'firstQuestion.suggestions.hitting.label', storyKey: 'firstQuestion.suggestions.hitting.story' },
  { id: 'screens', labelKey: 'firstQuestion.suggestions.screens.label', storyKey: 'firstQuestion.suggestions.screens.story' },
]);

export const EMPTY_MOMENT_CONTEXT = Object.freeze({
  location: null,
  mood: null,
  involved: null,
  urgency: null,
});

// A name is enough for a profile. Age, birthdate, and the intake stay optional.
export function firstChildName(name) {
  const trimmed = String(name ?? '').trim();
  return trimmed || null;
}

// Prompts stay up until this child (or this install, when there is no child)
// has a logged moment. After that the home screen is the returning one.
export function showFirstQuestionPrompts({ history, kidId } = {}) {
  const rows = Array.isArray(history) ? history : [];
  if (!kidId) return rows.length === 0;
  return !rows.some((entry) => entry && entry.kidId === kidId);
}

// The soft trial offer is for the first successful answer. It is not the
// hard paywall: dismissing it leaves the remaining free answers usable.
export function trialOfferDue({ entitled, status, stage, hasResponse, hasError, introPaywallShown }) {
  if (entitled || introPaywallShown) return false;
  if (status === 'shown' || status === 'dismissed' || status === 'accepted') return false;
  if (stage !== 'response' || !hasResponse || hasError) return false;
  return true;
}

export function trialOfferVisible({ entitled, status, stage, hasResponse, hasError, holding }) {
  if (!holding || entitled) return false;
  if (status === 'dismissed' || status === 'accepted') return false;
  if (stage !== 'response' || !hasResponse || hasError) return false;
  return true;
}

// One free answer left is the reminder. Zero is the hard paywall, and a
// null count (subscriber, or the server has not reported yet) stays quiet.
export function freeReminderDue({ entitled, freeRemaining, status }) {
  if (entitled || status === 'dismissed') return false;
  return freeRemaining === 1;
}

// Moments asked before a profile existed have no kidId. The first name claims
// them so they show up under that child.
export function claimUnscopedMoments(history, kidId) {
  if (!kidId || !Array.isArray(history)) return history;
  let changed = false;
  const next = history.map((entry) => {
    if (!entry || entry.kidId) return entry;
    changed = true;
    return { ...entry, kidId };
  });
  return changed ? next : history;
}
