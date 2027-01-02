// Remote questionnaire: fetched from a fixed URL on kidsit.ai, cached locally, with the
// bundled copy as the last resort. Order of preference at any moment:
//   valid remote copy > last good cached copy > bundled copy.
import bundled from './questionnaire.json' with { type: 'json' };
import { validateQuestionnaire } from './validate.js';

export const BUNDLED_QUESTIONNAIRE = bundled;

// Fixed URL on our own domain. The website serves the file from Vercel Blob,
// and storage can change later without an app release.
export const QUESTIONNAIRE_PROD_URL = 'https://kidsit.ai/app-questionnaire/questionnaire.json';
// Separate test copy, used only when a build sets VITE_QUESTIONNAIRE_URL.
export const QUESTIONNAIRE_PREVIEW_PATH = 'app-questionnaire/preview/questionnaire.json';
export const QUESTIONNAIRE_PREVIEW_URL = 'https://kidsit.ai/app-questionnaire/preview/questionnaire.json';

export const CACHE_KEY = 'kidai.questionnaire.v1';
const FETCH_TIMEOUT_MS = 6000;
const MAX_BYTES = 200000;

export function questionnaireUrl(env = (typeof import.meta !== 'undefined' && import.meta.env) || {}) {
  const override = String(env?.VITE_QUESTIONNAIRE_URL || '').trim();
  return /^https:\/\//.test(override) ? override : QUESTIONNAIRE_PROD_URL;
}

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function readCachedQuestionnaire(store = storage()) {
  try {
    const raw = store?.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const doc = parsed?.doc ?? parsed;
    return validateQuestionnaire(doc).ok ? doc : null;
  } catch {
    return null;
  }
}

export function writeCachedQuestionnaire(doc, store = storage()) {
  try { store?.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), doc })); } catch { /* quota or private mode */ }
}

// Synchronous best available copy, for the first render.
export function initialQuestionnaire(store = storage()) {
  const cached = readCachedQuestionnaire(store);
  if (cached && cached.version >= bundled.version) return { doc: cached, source: 'cache' };
  return { doc: bundled, source: 'bundled' };
}

// Downloads and validates the remote file. Resolves to the questionnaire to
// use and where it came from; never rejects.
export async function refreshQuestionnaire({ fetchImpl = typeof fetch !== 'undefined' ? fetch : null, url = questionnaireUrl(), store = storage(), timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  const fallback = () => initialQuestionnaire(store);
  if (!fetchImpl) return fallback();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, { cache: 'no-cache', signal: controller?.signal, headers: { Accept: 'application/json' } });
    if (!res || !res.ok) return { ...fallback(), error: `http ${res?.status}` };
    const text = await res.text();
    if (text.length > MAX_BYTES) return { ...fallback(), error: 'too large' };
    let doc;
    try { doc = JSON.parse(text); } catch { return { ...fallback(), error: 'invalid json' }; }
    const check = validateQuestionnaire(doc);
    if (!check.ok) return { ...fallback(), error: 'invalid questionnaire' };
    // An older remote file never replaces a newer bundled one shipped in an app update.
    if (doc.version < bundled.version) return { ...fallback(), error: 'remote older than bundled' };
    // Nor does it replace a newer cached copy; the cache stays untouched.
    const cached = readCachedQuestionnaire(store);
    if (cached && doc.version < cached.version) return { ...fallback(), error: 'remote older than cached' };
    writeCachedQuestionnaire(doc, store);
    return { doc, source: 'remote' };
  } catch (err) {
    return { ...fallback(), error: err?.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
