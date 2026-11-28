import OpenAI from 'openai';
import { requireEntitlement } from '../lib/entitlement.js';

export const DEFAULT_TRANSCRIBE_MODEL = 'gpt-transcribe';
export const DEFAULT_TRANSCRIBE_FALLBACK_MODEL = 'whisper-1';
export const TRANSCRIBE_LANGUAGE_HINTS = Object.freeze(['en', 'he', 'es']);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-RC-User',
};

export function getTranscribeModel(env = process.env) {
  const raw = String(env.OPENAI_TRANSCRIBE_MODEL || '').trim();
  return raw || DEFAULT_TRANSCRIBE_MODEL;
}

// Second model tried once when the first returns an empty transcript. With
// gpt-transcribe (since 10 Nov 2026), iPhone recordings from app builds
// <= 1.0.18 (audio/mp4 recorded as one blob, no timeslice) came back as "". whisper-1, used before that, is more lenient with such files, so
// it keeps the installed builds working until the fixed recorder ships.
// OPENAI_TRANSCRIBE_FALLBACK_MODEL=off turns it off. whisper-1 shuts down on
// 26 Feb 2027.
export function getTranscribeFallbackModel(env = process.env) {
  const raw = String(env.OPENAI_TRANSCRIBE_FALLBACK_MODEL ?? '').trim();
  if (/^(off|none|0|false)$/i.test(raw)) return null;
  const model = raw || DEFAULT_TRANSCRIBE_FALLBACK_MODEL;
  return model === getTranscribeModel(env) ? null : model;
}

export function isLegacyWhisperModel(model) {
  return String(model || '').toLowerCase().startsWith('whisper');
}

export function normalizeTranscribeLanguage(lang) {
  return TRANSCRIBE_LANGUAGE_HINTS.includes(lang) ? lang : undefined;
}

export function buildTranscribeParams({ file, language, env = process.env, model: forcedModel }) {
  const model = forcedModel || getTranscribeModel(env);
  const lang = normalizeTranscribeLanguage(language);
  const params = {
    file,
    model,
    // gpt-transcribe is documented to return JSON. verbose_json / srt / vtt
    // are not assumed to work; the app only needs the transcript text.
    response_format: 'json',
  };
  if (lang) {
    // Official migration guide: gpt-transcribe uses `languages` and must not
    // also send the legacy singular `language`. whisper-1 still uses `language`.
    if (isLegacyWhisperModel(model)) params.language = lang;
    else params.languages = [lang];
  }
  return params;
}

// Transcribe with the configured model; on an empty transcript, try the
// fallback model once. Logs sizes and lengths only, never the transcript.
export async function transcribeWithFallback({ client, file, language, env = process.env, log = console.log }) {
  const primary = getTranscribeModel(env);
  const first = await client.audio.transcriptions.create(
    buildTranscribeParams({ file, language, env, model: primary }),
  );
  let text = String(first?.text || '').trim();
  let model = primary;
  const fallback = getTranscribeFallbackModel(env);
  if (!text && fallback) {
    const second = await client.audio.transcriptions.create(
      buildTranscribeParams({ file, language, env, model: fallback }),
    );
    text = String(second?.text || '').trim();
    model = fallback;
  }
  log(`[transcribe] model=${primary}${model !== primary ? ` fallback=${model}` : ''} `
    + `type=${file?.type || '-'} name=${file?.name || '-'} bytes=${file?.size ?? '-'} `
    + `lang=${normalizeTranscribeLanguage(language) || '-'} chars=${text.length}`);
  return { text, model };
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method not allowed' }), {
      status: 405, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
  const denied = await requireEntitlement(req, CORS);
  if (denied) return denied;
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return new Response(JSON.stringify({ error: 'OPENAI_API_KEY not configured' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!file) {
      return new Response(JSON.stringify({ error: 'no file' }), {
        status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      });
    }
    const client = new OpenAI({ apiKey: key });
    // Language hint stops the model mis-detecting accented speech (English with
    // an Israeli accent came back as Hebrew/Arabic). Only trust known values.
    const language = formData.get('language');
    const { text } = await transcribeWithFallback({ client, file, language });
    return new Response(JSON.stringify({ text }), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'server error' }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
}
