// Answer storage and migration for the intake questionnaire.
//
// Stored on the kid as `intake`:
//   { answers: { [questionId]: [optionId | "1".."5"] }, other: { [qid]: text },
//     text: { [qid]: text }, completedAt, questionnaireVersion }
// Answers are keyed by stable ids, so changing wording in the JSON never
// loses an answer. Retired questions (e.g. the old "emotions" question) stay
// stored and are still read by guidance.
import { listQuestions, scaleFor } from './validate.js';

export const EMPTY_INTAKE = { answers: {}, other: {}, text: {} };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// Old answers map forward by id unchanged. Only the shape is normalised.
export function normalizeIntake(intake) {
  if (!isObj(intake)) return { ...EMPTY_INTAKE, answers: {}, other: {}, text: {} };
  return {
    ...intake,
    answers: isObj(intake.answers) ? { ...intake.answers } : {},
    other: isObj(intake.other) ? { ...intake.other } : {},
    text: isObj(intake.text) ? { ...intake.text } : {},
  };
}

export function isAnswered(q, intake) {
  if (!intake) return false;
  if (q.type === 'text') return !!String(intake.text?.[q.id] ?? '').trim();
  const v = intake.answers?.[q.id];
  return Array.isArray(v) && v.length > 0;
}

// The questionnaire version this intake was last saved or reviewed against.
// Intakes saved before versions existed are version 1.
export function intakeVersion(intake) {
  const v = Number(intake?.questionnaireVersion);
  return Number.isInteger(v) && v >= 1 ? v : 1;
}

export function hasCompletedIntake(intake) {
  if (!isObj(intake)) return false;
  if (intake.completedAt) return true;
  return Object.keys(intake.answers || {}).length > 0 || Object.keys(intake.text || {}).length > 0;
}

// Questions added after the parent last completed or reviewed the intake and
// still unanswered. Existing users are offered only these, once per version.
export function pendingNewQuestions(doc, intake) {
  if (!hasCompletedIntake(intake)) return [];
  const seen = intakeVersion(intake);
  if (Number(intake?.updatePromptDismissedVersion) >= doc.version) return [];
  return listQuestions(doc).filter((q) => (q.since ?? 1) > seen && !isAnswered(q, intake));
}

// Marks the one-time update card as dismissed for this version. Saved answers are kept.
export function dismissUpdatePrompt(intake, version) {
  if (!intake) return intake;
  return { ...intake, updatePromptDismissedVersion: version };
}

// Drops answers that no longer fit the questionnaire (removed option, value
// outside the scale) while keeping retired answers untouched.
export function pruneIntake(doc, intake) {
  const out = normalizeIntake(intake);
  for (const q of listQuestions(doc)) {
    const v = out.answers[q.id];
    if (!Array.isArray(v)) continue;
    if (q.type === 'scale') {
      const s = scaleFor(q, q.section);
      out.answers[q.id] = v.filter((x) => /^\d+$/.test(String(x)) && Number(x) >= s.min && Number(x) <= s.max).slice(0, 1);
    } else if (q.options) {
      const allowed = new Set(q.options.map((o) => o.id));
      out.answers[q.id] = v.filter((x) => allowed.has(x)).slice(0, q.max || 8);
    }
    if (!out.answers[q.id].length) delete out.answers[q.id];
  }
  return out;
}
