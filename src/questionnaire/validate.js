// Validates a questionnaire file against schema "kidsit-questionnaire/1".
// Shared by the app (remote/cached copies), the CLI validator and the tests.
// Plain JS with no dependencies, so Node and the browser bundle both run it.
// The machine-readable contract is questionnaire.schema.json; this adds the
// cross-field rules JSON Schema cannot express (unique ids, scale ranges...).

export const QUESTIONNAIRE_SCHEMA = 'kidsit-questionnaire/1';

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const TYPES = new Set(['single', 'multi', 'scale', 'text']);
const LAYOUTS = new Set(['steps', 'group']);
const REQUIRED_LANGS = ['he', 'en'];
const KNOWN_LANGS = ['he', 'en', 'es'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function checkText(value, path, errors, { required = true } = {}) {
  if (value == null) {
    if (required) errors.push(`${path}: missing text`);
    return;
  }
  if (!isObj(value)) { errors.push(`${path}: must be an object with he and en`); return; }
  for (const lang of REQUIRED_LANGS) {
    if (typeof value[lang] !== 'string' || !value[lang].trim()) errors.push(`${path}.${lang}: missing or empty`);
  }
  for (const [lang, v] of Object.entries(value)) {
    if (!KNOWN_LANGS.includes(lang)) errors.push(`${path}.${lang}: unknown language`);
    else if (typeof v !== 'string') errors.push(`${path}.${lang}: must be a string`);
    else if (v.length > 600) errors.push(`${path}.${lang}: longer than 600 characters`);
  }
}

function checkScale(scale, path, errors) {
  if (!isObj(scale)) { errors.push(`${path}: scale question needs a scale`); return; }
  const { min, max } = scale;
  if (!Number.isInteger(min) || !Number.isInteger(max)) errors.push(`${path}: min and max must be integers`);
  else if (min < 0 || max > 10 || max - min < 1 || max - min > 9) errors.push(`${path}: scale must span 2 to 10 steps within 0..10`);
  checkText(scale.minLabel, `${path}.minLabel`, errors);
  checkText(scale.maxLabel, `${path}.maxLabel`, errors);
}

function checkSince(v, path, errors) {
  if (v != null && (!Number.isInteger(v) || v < 1)) errors.push(`${path}: since must be a positive integer`);
}

export function validateQuestionnaire(doc) {
  const errors = [];
  if (!isObj(doc)) return { ok: false, errors: ['root: must be an object'] };
  if (doc.schema !== QUESTIONNAIRE_SCHEMA) errors.push(`schema: must be "${QUESTIONNAIRE_SCHEMA}"`);
  if (!Number.isInteger(doc.version) || doc.version < 1) errors.push('version: must be a positive integer');
  if (!Array.isArray(doc.sections) || doc.sections.length === 0) {
    errors.push('sections: must be a non-empty array');
    return { ok: false, errors };
  }
  if (doc.sections.length > 10) errors.push('sections: at most 10');

  const ids = new Map();
  const claim = (id, path) => {
    if (typeof id !== 'string' || !ID.test(id)) { errors.push(`${path}: id must match ${ID}`); return; }
    if (ids.has(id)) errors.push(`${path}: duplicate id "${id}" (also at ${ids.get(id)})`);
    else ids.set(id, path);
  };

  let questionCount = 0;
  doc.sections.forEach((s, si) => {
    const sp = `sections[${si}]`;
    if (!isObj(s)) { errors.push(`${sp}: must be an object`); return; }
    claim(s.id, sp);
    if (!LAYOUTS.has(s.layout)) errors.push(`${sp}.layout: must be "steps" or "group"`);
    checkText(s.title, `${sp}.title`, errors, { required: false });
    checkText(s.instruction, `${sp}.instruction`, errors, { required: false });
    checkSince(s.since, `${sp}.since`, errors);
    if (s.optional != null && typeof s.optional !== 'boolean') errors.push(`${sp}.optional: must be boolean`);
    if (s.layout === 'group') checkScale(s.scale, `${sp}.scale`, errors);
    if (!Array.isArray(s.questions) || s.questions.length === 0) { errors.push(`${sp}.questions: must be a non-empty array`); return; }
    s.questions.forEach((q, qi) => {
      const qp = `${sp}.questions[${qi}]`;
      questionCount++;
      if (!isObj(q)) { errors.push(`${qp}: must be an object`); return; }
      claim(q.id, qp);
      if (!TYPES.has(q.type)) errors.push(`${qp}.type: must be single, multi, scale or text`);
      if (s.layout === 'group' && q.type !== 'scale') errors.push(`${qp}.type: a group section holds only scale statements`);
      checkText(q.title, `${qp}.title`, errors);
      checkText(q.placeholder, `${qp}.placeholder`, errors, { required: false });
      checkText(q.otherPlaceholder, `${qp}.otherPlaceholder`, errors, { required: false });
      checkSince(q.since, `${qp}.since`, errors);
      if (q.since != null && Number.isInteger(doc.version) && q.since > doc.version) errors.push(`${qp}.since: later than version`);
      if (q.required != null && typeof q.required !== 'boolean') errors.push(`${qp}.required: must be boolean`);
      if (typeof q.guidanceLabel !== 'string' || !q.guidanceLabel.trim()) errors.push(`${qp}.guidanceLabel: missing English label for the guidance prompt`);
      if (q.type === 'scale') {
        if (s.layout !== 'group') checkScale(q.scale, `${qp}.scale`, errors);
        else if (q.scale != null) checkScale(q.scale, `${qp}.scale`, errors);
        if (q.options != null) errors.push(`${qp}.options: scale questions have no options`);
      }
      if (q.type === 'single' || q.type === 'multi') {
        if (!Array.isArray(q.options) || q.options.length < 2) { errors.push(`${qp}.options: need at least 2 options`); return; }
        if (q.options.length > 30) errors.push(`${qp}.options: at most 30`);
        const max = q.max ?? 1;
        if (!Number.isInteger(max) || max < 1) errors.push(`${qp}.max: must be a positive integer`);
        if (q.type === 'single' && max !== 1) errors.push(`${qp}.max: single choice must have max 1`);
        const seen = new Set();
        let others = 0;
        q.options.forEach((o, oi) => {
          const op = `${qp}.options[${oi}]`;
          if (!isObj(o)) { errors.push(`${op}: must be an object`); return; }
          if (typeof o.id !== 'string' || !/^[a-z0-9][a-z0-9_]{0,39}$/.test(o.id)) errors.push(`${op}.id: invalid option id`);
          else if (seen.has(o.id)) errors.push(`${op}.id: duplicate option id "${o.id}"`);
          else seen.add(o.id);
          checkText(o.text, `${op}.text`, errors);
          checkSince(o.since, `${op}.since`, errors);
          if (typeof o.guidance !== 'string' || !o.guidance.trim()) errors.push(`${op}.guidance: missing English text for the guidance prompt`);
          if (o.other) others++;
        });
        if (others > 1) errors.push(`${qp}.options: at most one "other" option`);
      }
    });
  });
  if (questionCount > 40) errors.push('questions: at most 40 in total');

  if (doc.retired != null) {
    if (!Array.isArray(doc.retired)) errors.push('retired: must be an array');
    else doc.retired.forEach((q, i) => {
      const qp = `retired[${i}]`;
      if (!isObj(q)) { errors.push(`${qp}: must be an object`); return; }
      claim(q.id, qp);
      if (typeof q.guidanceLabel !== 'string' || !q.guidanceLabel.trim()) errors.push(`${qp}.guidanceLabel: missing`);
      if (q.options != null) {
        if (!Array.isArray(q.options)) errors.push(`${qp}.options: must be an array`);
        else q.options.forEach((o, oi) => {
          if (!isObj(o) || typeof o.id !== 'string') errors.push(`${qp}.options[${oi}]: needs an id`);
          else if (typeof o.guidance !== 'string') errors.push(`${qp}.options[${oi}].guidance: missing`);
        });
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

// Every question in display order, with its section attached.
export function listQuestions(doc) {
  const out = [];
  for (const s of doc?.sections || []) for (const q of s.questions || []) out.push({ ...q, section: s });
  return out;
}

// Screens: a "steps" section shows one question per screen, a "group"
// section shows all its statements on one screen.
export function listScreens(doc, { only = null } = {}) {
  const screens = [];
  for (const s of doc?.sections || []) {
    const qs = (s.questions || []).filter((q) => !only || only.has(q.id));
    if (!qs.length) continue;
    if (s.layout === 'group') screens.push({ kind: 'group', section: s, questions: qs });
    else for (const q of qs) screens.push({ kind: 'question', section: s, questions: [q] });
  }
  return screens;
}

export function scaleFor(q, section) {
  return q.scale || section?.scale || null;
}

// Picks the text for a language, falling back to English.
export function pickText(text, lang) {
  if (!text) return '';
  const code = String(lang || 'en').split('-')[0].toLowerCase();
  return text[code] || text.en || text.he || '';
}
