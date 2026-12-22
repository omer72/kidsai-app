import i18n from './i18n';
import { getAppUserId } from './billing';
import { buildGuidanceRequest } from './guidanceRequest';
import { audioFileName } from './audioFile';

const API_BASE = (import.meta.env.VITE_API_BASE || '').trim().replace(/\/$/, '');

async function authHeaders() {
  const uid = await getAppUserId();
  return uid ? { 'X-RC-User': uid } : {};
}

// 429 is fair use (per-IP rate limit or the daily cap), not a paywall: show
// a friendly message the flows display as is.
function fairUseError() {
  const e = new Error(i18n.t('errors.fairUse'));
  e.friendly = true;
  return e;
}

export function hasApiKey() {
  return !!API_BASE;
}

export async function getGuidance({ story, ctx, kid, history }) {
  if (!API_BASE) throw new Error('VITE_API_BASE not configured');
  const language = (i18n.language || 'en').split('-')[0];
  const r = await fetch(`${API_BASE}/api/guidance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(buildGuidanceRequest({ story, ctx, kid, history, language })),
  });
  if (r.status === 429) throw fairUseError();
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`Guidance request failed (${r.status}): ${t.slice(0, 200)}`);
  }
  return { guidance: await r.json() };
}

export async function transcribeAudio(blob) {
  if (!API_BASE) throw new Error('VITE_API_BASE not configured');
  const type = (blob.type || 'audio/webm').split(';')[0].trim();
  const file = new File([blob], audioFileName(type), { type });
  const form = new FormData();
  form.append('file', file);
  form.append('language', (i18n.language || 'en').split('-')[0]);
  const r = await fetch(`${API_BASE}/api/transcribe`, {
    method: 'POST', headers: await authHeaders(), body: form,
  });
  if (r.status === 429) throw fairUseError();
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`Transcription failed (${r.status}): ${t.slice(0, 200)}`);
  }
  const { text } = await r.json();
  return text || '';
}
