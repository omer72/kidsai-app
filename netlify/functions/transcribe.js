import OpenAI from 'openai';
import { requireEntitlement } from '../lib/entitlement.js';

export const DEFAULT_TRANSCRIBE_MODEL = 'gpt-transcribe';
export const DEFAULT_TRANSCRIBE_FALLBACK_MODEL = 'whisper-1';
export const TRANSCRIBE_LANGUAGE_HINTS = Object.freeze(['en', 'he', 'es']);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-RC-User, X-App-Version',
};

// One log token. Anything outside this set is dropped, so a header like
// "a b uid=evil" cannot add a fake field. Empty means the client didn't say.
export function normalizeAppVersion(value) {
  const raw = String(value ?? '');
  if (!raw || raw.length > 64) return '';
  // No trim: a trailing newline must not become a valid token.
  if (!/^[A-Za-z0-9 ._()-]+$/.test(raw)) return '';
  return raw;
}

export function getTranscribeModel(env = process.env) {
  const raw = String(env.OPENAI_TRANSCRIBE_MODEL || '').trim();
  return raw || DEFAULT_TRANSCRIBE_MODEL;
}

// Second model tried once when the primary returns an empty transcript or
// throws. An invalid upload used to 500 on the primary call before this
// backup ran. OPENAI_TRANSCRIBE_FALLBACK_MODEL=off turns it off. whisper-1
// shuts down on 26 Feb 2027.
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

const MP4_CONTAINERS = new Set([
  'moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta', 'mvex', 'moof', 'traf',
]);

function fourcc(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

// mvhd and mdhd share this layout. duration 0 is kept (not turned into ms):
// iOS MediaRecorder writes 0 in mvhd for a fragmented file whose real length
// is in mehd or in the moof sample tables.
function parseTimescaleDuration(view, start, end) {
  if (start >= end) return null;
  const version = view.getUint8(start);
  let timescale = 0;
  let duration = 0;
  if (version === 0) {
    if (start + 20 > end) return null;
    timescale = view.getUint32(start + 12);
    duration = view.getUint32(start + 16);
    if (duration === 0xffffffff) duration = 0;
  } else if (version === 1) {
    if (start + 32 > end) return null;
    timescale = view.getUint32(start + 20);
    const big = view.getBigUint64(start + 24);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    duration = Number(big);
  } else {
    return null;
  }
  if (!timescale) return null;
  return { timescale, duration };
}

function parseMehd(view, start, end) {
  if (start + 8 > end) return 0;
  const version = view.getUint8(start);
  if (version === 0) return view.getUint32(start + 4);
  if (version === 1 && start + 12 <= end) {
    const big = view.getBigUint64(start + 4);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
    return Number(big);
  }
  return 0;
}

// tfhd flags: default-sample-duration-present is 0x000008.
function parseTfhdDefaultDuration(view, start, end) {
  if (start + 8 > end) return null;
  const flags = view.getUint32(start) & 0xffffff;
  let cursor = start + 8;
  if (flags & 0x000001) cursor += 8;
  if (flags & 0x000002) cursor += 4;
  if (!(flags & 0x000008) || cursor + 4 > end) return null;
  return view.getUint32(cursor);
}

// Sum of sample durations in the track timescale. Missing per-sample
// durations use the tfhd default. A hostile sample_count stops at the box end.
function parseTrunUnits(view, start, end, defaultDuration) {
  if (start + 8 > end) return 0;
  const flags = view.getUint32(start) & 0xffffff;
  const count = view.getUint32(start + 4);
  if (!count || count > 5_000_000) return 0;
  let cursor = start + 8;
  if (flags & 0x000001) cursor += 4;
  if (flags & 0x000004) cursor += 4;
  const hasDuration = (flags & 0x000100) !== 0;
  const hasSize = (flags & 0x000200) !== 0;
  const hasFlags = (flags & 0x000400) !== 0;
  const hasComposition = (flags & 0x000800) !== 0;
  if (!hasDuration) return (defaultDuration || 0) * count;
  const step = 4 + (hasSize ? 4 : 0) + (hasFlags ? 4 : 0) + (hasComposition ? 4 : 0);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 4 > end) break;
    sum += view.getUint32(cursor);
    cursor += step;
  }
  return sum;
}

function parseSttsUnits(view, start, end) {
  if (start + 8 > end) return 0;
  const count = view.getUint32(start + 4);
  if (!count || count > 100_000) return 0;
  let cursor = start + 8;
  let sum = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 8 > end) break;
    sum += view.getUint32(cursor) * view.getUint32(cursor + 4);
    cursor += 8;
  }
  return sum;
}

function msFrom(units, timescale) {
  if (!units || !timescale) return null;
  return Math.round((units / timescale) * 1000);
}

function mp4DurationMs(view) {
  const found = {
    mvhd: null,
    mdhd: null,
    mehd: 0,
    trunUnits: 0,
    sttsUnits: 0,
    tfhdDefault: null,
  };
  function walk(start, end) {
    let offset = start;
    while (offset + 8 <= end) {
      let size = view.getUint32(offset);
      const type = fourcc(view, offset + 4);
      let header = 8;
      if (size === 1) {
        if (offset + 16 > end) return;
        const big = view.getBigUint64(offset + 8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return;
        size = Number(big);
        header = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < header || offset + size > end) return;
      const body = offset + header;
      const boxEnd = offset + size;
      if (type === 'mvhd') found.mvhd = parseTimescaleDuration(view, body, boxEnd) || found.mvhd;
      else if (type === 'mdhd' && !found.mdhd) found.mdhd = parseTimescaleDuration(view, body, boxEnd);
      else if (type === 'mehd') found.mehd = parseMehd(view, body, boxEnd);
      else if (type === 'tfhd') {
        const duration = parseTfhdDefaultDuration(view, body, boxEnd);
        if (duration != null) found.tfhdDefault = duration;
      } else if (type === 'trun') found.trunUnits += parseTrunUnits(view, body, boxEnd, found.tfhdDefault);
      else if (type === 'stts') found.sttsUnits += parseSttsUnits(view, body, boxEnd);
      else if (MP4_CONTAINERS.has(type)) {
        const savedDefault = found.tfhdDefault;
        if (type === 'traf') found.tfhdDefault = null;
        walk(body, boxEnd);
        if (type === 'traf') found.tfhdDefault = savedDefault;
      }
      offset += size;
    }
  }
  walk(0, view.byteLength);
  const movieScale = found.mvhd?.timescale || 0;
  const trackScale = found.mdhd?.timescale || movieScale;
  // A positive mvhd is a finished file. iOS leaves it at 0 and puts the
  // length in mehd or in the fragment sample tables.
  if (found.mvhd?.duration > 0) return msFrom(found.mvhd.duration, movieScale);
  if (found.mehd > 0) return msFrom(found.mehd, movieScale || trackScale);
  if (found.trunUnits > 0) return msFrom(found.trunUnits, trackScale);
  if (found.sttsUnits > 0) return msFrom(found.sttsUnits, trackScale);
  if (found.mdhd?.duration > 0) return msFrom(found.mdhd.duration, found.mdhd.timescale);
  return null;
}

function wavDurationMs(view) {
  if (view.byteLength < 44) return null;
  if (fourcc(view, 0) !== 'RIFF' || fourcc(view, 8) !== 'WAVE') return null;
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  while (offset + 8 <= view.byteLength) {
    const id = fourcc(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body > view.byteLength) return null;
    if (id === 'fmt ' && size >= 16 && body + 16 <= view.byteLength) {
      byteRate = view.getUint32(body + 8, true);
    } else if (id === 'data') {
      dataSize = size;
      break;
    }
    const step = size + (size % 2);
    if (!step || body + step > view.byteLength) return byteRate && dataSize
      ? Math.round((dataSize / byteRate) * 1000)
      : null;
    offset = body + step;
  }
  if (!byteRate || !dataSize) return null;
  return Math.round((dataSize / byteRate) * 1000);
}

// Positive duration in ms, or null when the container doesn't say (webm, or an
// iOS fragmented MP4 whose mvhd is 0 and has no mehd/trun/stts). Never 0:
// that value was a misread of the empty movie header.
export function audioDurationMs(bytes) {
  if (!bytes || bytes.byteLength < 12) return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (fourcc(view, 0) === 'RIFF') return wavDurationMs(view);
    return mp4DurationMs(view);
  } catch {
    return null;
  }
}

async function probeDurationMs(file) {
  try {
    if (typeof file?.arrayBuffer !== 'function') return null;
    return audioDurationMs(new Uint8Array(await file.arrayBuffer()));
  } catch {
    return null;
  }
}

function fileMeta(file, language, durationMs, appVersion) {
  return `type=${file?.type || '-'} name=${file?.name || '-'} bytes=${file?.size ?? '-'} `
    + `durationMs=${durationMs == null ? 'unknown' : durationMs} `
    + `lang=${normalizeTranscribeLanguage(language) || '-'} app=${appVersion || '-'}`;
}

// Transcribe with the configured model. An empty transcript or a thrown
// primary call tries the fallback once. Logs sizes and lengths only, never
// the transcript.
export async function transcribeWithFallback({
  client, file, language, env = process.env, log = console.log, appVersion = '',
}) {
  const primary = getTranscribeModel(env);
  const durationMs = await probeDurationMs(file);
  const meta = fileMeta(file, language, durationMs, normalizeAppVersion(appVersion));
  let text = '';
  let model = primary;
  let filtered = false;
  let primaryError = null;
  try {
    const first = await client.audio.transcriptions.create(
      buildTranscribeParams({ file, language, env, model: primary }),
    );
    text = String(first?.text || '').trim();
  } catch (err) {
    primaryError = err;
    log(`[transcribe] primary=${primary} failed (${err?.message || 'unknown error'}) ${meta}`);
  }
  const fallback = getTranscribeFallbackModel(env);
  if ((primaryError || !text) && fallback) {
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
      if (primaryError) {
        log(`[transcribe] fallback=${fallback} failed (${err?.message || 'unknown error'}) — primary also failed`);
        throw primaryError;
      }
      // The primary already succeeded with "". A fallback error must not
      // become a 500; the app then shows "couldn't hear".
      log(`[transcribe] fallback=${fallback} failed (${err?.message || 'unknown error'}) — using empty primary`);
      text = '';
      model = primary;
    }
  } else if (primaryError) {
    throw primaryError;
  }
  log(`[transcribe] model=${primary}${model !== primary || filtered ? ` fallback=${fallback}` : ''} `
    + `${filtered ? 'filtered=silence-hallucination ' : ''}`
    + `${meta} chars=${text.length}`);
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
    const appVersion = normalizeAppVersion(req.headers.get('x-app-version'));
    const { text } = await transcribeWithFallback({ client, file, language, appVersion });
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
