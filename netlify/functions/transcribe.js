import OpenAI from 'openai';
import { requireEntitlement } from '../lib/entitlement.js';
import { transcriptMaskSignals } from '../lib/transcript-masks.js';
import { classifyByKeywords } from '../lib/safety.js';

// Served only at /api/transcribe: with a custom path, Netlify no longer serves the
// default /.netlify/functions/transcribe URL, so this per-IP fair-use limit (429)
// cannot be bypassed. Max 2 code-based rate-limit rules on the smaller plans.
export const config = {
  path: '/api/transcribe',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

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


// Well-known whisper-1 silence hallucinations. Compared only as a normalized
// exact match of the whole transcript (never a substring), and only against
// the fallback response. gpt-transcribe results are left alone.
export const WHISPER_SILENCE_HALLUCINATIONS = Object.freeze([
  'Thank you for watching',
  'Thanks for watching',
  'Thank you for watching the video',
  'Thanks for watching the video',
  'Thank you for watching this video',
  'Thanks for watching this video',
  'Thank you.',
  'Thank you',
  'Thanks.',
  'Thanks',
  'תודה רבה',
  'תודה',
  'תודה רבה לכם',
  'תודה שצפיתם',
  'תודה שצפית',
  'תודה על הצפייה',
  'Gracias por ver el video',
  'Gracias por ver el vídeo',
  'Gracias por ver este video',
  'Gracias por ver',
  'Subtítulos realizados por la comunidad de Amara.org',
]);

export function normalizeWhisperTranscript(text) {
  return String(text || '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const HALLUCINATION_SET = new Set(WHISPER_SILENCE_HALLUCINATIONS.map(normalizeWhisperTranscript));

export function isWhisperSilenceHallucination(text) {
  const normalized = normalizeWhisperTranscript(text);
  return normalized.length > 0 && HALLUCINATION_SET.has(normalized);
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
  let filtered = false;
  const fallback = getTranscribeFallbackModel(env);
  if (!text && fallback) {
    try {
      const second = await client.audio.transcriptions.create(
        buildTranscribeParams({ file, language, env, model: fallback }),
      );
      const fallbackText = String(second?.text || '').trim();
      if (isWhisperSilenceHallucination(fallbackText)) {
        // Log that we dropped a known silence phrase; never the phrase itself.
        log(`[transcribe] fallback=${fallback} filtered=silence-hallucination`);
        filtered = true;
        text = '';
        model = fallback;
      } else {
        text = fallbackText;
        model = fallback;
      }
    } catch (err) {
      // The primary already succeeded with "". A fallback error must not
      // become a 500; the app then shows "couldn't hear".
      log(`[transcribe] fallback=${fallback} failed (${err?.message || 'unknown error'}) — using empty primary`);
      text = '';
      model = primary;
    }
  }
  // A non-empty transcript can still omit words. Retry once with the other
  // model, using the same recording, and keep the retry only if it improves
  // on the original. If the retry fails, the original transcript still goes
  // through the guidance safety layer.
  if (text && model === primary && fallback && transcriptMaskSignals(text).detected) {
    try {
      const params = buildTranscribeParams({ file, language, env, model: fallback });
      params.prompt = language === 'he'
        ? 'הורה מספר על מצב עם הילד או הילדה שלו, במשפטים מלאים ועם כל המילים שנאמרו.'
        : language === 'es'
          ? 'Un padre o una madre cuenta lo que pasó con su hijo o hija, con frases completas y todas las palabras dichas.'
          : 'A parent describes a situation with their child, in complete sentences with every word that was spoken.';
      const second = await client.audio.transcriptions.create(params, { timeout: 10000, maxRetries: 0 });
      const retryText = String(second?.text || '').trim();
      const originalMasks = transcriptMaskSignals(text);
      const retryMasks = transcriptMaskSignals(retryText);
      const words = (v) => (v.match(/[\p{L}\p{N}]+/gu) || []).length;
      const originalWords = words(text);
      const retryWords = words(retryText);
      const improved = retryText && !(isLegacyWhisperModel(fallback) && isWhisperSilenceHallucination(retryText))
        && retryMasks.count < originalMasks.count
        && retryWords >= Math.ceil(originalWords * 0.8)
        // Do not replace a visible emergency signal with a transcript that lost it.
        && (classifyByKeywords(text).risk !== 'emergency' || classifyByKeywords(retryText).risk === 'emergency');
      log('[transcribe] masked-transcript retry=' + fallback + (improved ? ' used' : ' kept-original'));
      if (improved) {
        text = retryText;
        model = fallback;
      }
    } catch (err) {
      log('[transcribe] masked-transcript retry=' + fallback + ' failed (' + (err?.status || err?.name || 'error') + ') — kept-original');
    }
  }

  log(`[transcribe] model=${primary}${model !== primary || filtered ? ` fallback=${fallback}` : ''} `
    + `${filtered ? 'filtered=silence-hallucination ' : ''}`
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
