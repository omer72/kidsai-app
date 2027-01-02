// Server-side copy of the remote questionnaire for guidance.js.
// Same fallback order as the app: valid remote > last good copy fetched by
// this function instance > bundled copy. A failed or invalid download never
// blocks guidance.
import bundled from '../../src/questionnaire/questionnaire.json' with { type: 'json' };
import { validateQuestionnaire } from '../../src/questionnaire/validate.js';

export const QUESTIONNAIRE_PROD_URL = 'https://kidsit.ai/app-questionnaire/questionnaire.json';
export const QUESTIONNAIRE_PREVIEW_URL = 'https://kidsit.ai/app-questionnaire/preview/questionnaire.json';
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 2500;
const MAX_BYTES = 200000;

let lastGood = null;
let checkedAt = 0;
let inflight = null;

export function currentQuestionnaire() {
  if (lastGood && lastGood.version >= bundled.version) return lastGood;
  return bundled;
}

export function questionnaireUrl(env = process.env) {
  const override = String(env?.QUESTIONNAIRE_URL || '').trim();
  return /^https:\/\//.test(override) ? override : QUESTIONNAIRE_PROD_URL;
}

async function download(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res?.ok) return null;
    const text = await res.text();
    if (text.length > MAX_BYTES) return null;
    const doc = JSON.parse(text);
    return validateQuestionnaire(doc).ok ? doc : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadQuestionnaire({ fetchImpl = globalThis.fetch, env = process.env, now = Date.now() } = {}) {
  if (!fetchImpl || (checkedAt && now - checkedAt < TTL_MS)) return currentQuestionnaire();
  if (!inflight) {
    inflight = download(fetchImpl, questionnaireUrl(env)).then((doc) => {
      checkedAt = Date.now();
      if (doc && (!lastGood || doc.version >= lastGood.version) && doc.version >= bundled.version) lastGood = doc;
      inflight = null;
    });
  }
  await inflight;
  return currentQuestionnaire();
}

export function resetQuestionnaireCacheForTests() {
  lastGood = null;
  checkedAt = 0;
  inflight = null;
}
