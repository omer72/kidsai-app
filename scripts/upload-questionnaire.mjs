#!/usr/bin/env node
// Publishes the questionnaire JSON to Vercel Blob (store "kidsit-blog-audio",
// connected to the Vercel project kidsit-ai), the same store the blog audio uses.
//
//   npm run questionnaire:upload                          preview copy (default)
//   npm run questionnaire:upload -- --target production --confirm-production
//
// Always validates first and refuses to upload an invalid file.
// Needs the store's read-write token in BLOB_READ_WRITE_TOKEN (never commit it),
// or a logged-in Vercel CLI linked to kidsit-ai.
// Production uploads first save the current production file under
// app-questionnaire/history/ so it can be restored (rollback).
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { validateQuestionnaire } from '../src/questionnaire/validate.js';

export const BLOB_HOST = 'https://kzkqlmkjzjrtpqmf.public.blob.vercel-storage.com';
export const PATHS = {
  preview: 'app-questionnaire/preview/questionnaire.json',
  production: 'app-questionnaire/questionnaire.json',
};
const HISTORY_PREFIX = 'app-questionnaire/history/';
// Uploads go to Blob; the app and server read the same file through kidsit.ai.
const PUBLIC_URLS = {
  preview: 'https://kidsit.ai/app-questionnaire/preview/questionnaire.json',
  production: 'https://kidsit.ai/app-questionnaire/questionnaire.json',
};

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const target = opt('--target') || 'preview';
const file = resolve(opt('--file') || 'src/questionnaire/questionnaire.json');
const dryRun = args.includes('--dry-run');

if (!PATHS[target]) { console.error('--target must be preview or production'); process.exit(1); }
if (target === 'production' && !args.includes('--confirm-production') && !dryRun) {
  console.error('Refusing to overwrite the production questionnaire without --confirm-production.');
  process.exit(1);
}

let doc;
try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
  console.error(`INVALID: ${file}: ${err.message}`); process.exit(1);
}
const check = validateQuestionnaire(doc);
if (!check.ok) {
  console.error(`INVALID: ${file}`);
  for (const e of check.errors) console.error(`  - ${e}`);
  process.exit(1);
}

const pathname = PATHS[target];
console.log(`Valid: ${file} (version ${doc.version})`);
console.log(`Target: ${target} -> ${BLOB_HOST}/${pathname}`);
console.log(`App URL: ${PUBLIC_URLS[target]}`);
if (dryRun) { console.log('Dry run: nothing uploaded.'); process.exit(0); }

function vercel(argv) {
  const r = spawnSync('vercel', ['blob', ...argv], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

if (target === 'production') {
  const current = await fetch(`${BLOB_HOST}/${PATHS.production}`, { cache: 'no-store' }).catch(() => null);
  if (current?.ok) {
    const text = await current.text();
    let prevVersion = 'unknown';
    try { prevVersion = JSON.parse(text).version; } catch { /* keep unknown */ }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = join(mkdtempSync(join(tmpdir(), 'questionnaire-')), 'questionnaire.json');
    writeFileSync(backup, text);
    const historyPath = `${HISTORY_PREFIX}questionnaire-v${prevVersion}-${stamp}.json`;
    const saved = vercel(['put', backup, '--pathname', historyPath, '--access', 'public', '--content-type', 'application/json']);
    if (!saved.ok) { console.error('Could not save the current production file to history; aborting.'); process.exit(1); }
    console.log(`Saved previous production file: ${BLOB_HOST}/${historyPath}`);
  }
}

const put = vercel(['put', file, '--pathname', pathname, '--access', 'public', '--content-type', 'application/json',
  '--allow-overwrite', '--cache-control-max-age', '60']);
if (!put.ok) {
  console.error('Upload failed. Is the Vercel CLI logged in (vercel login) and linked to kidsit-ai, or BLOB_READ_WRITE_TOKEN set?');
  process.exit(1);
}
console.log(`Uploaded to Blob. App URL: ${PUBLIC_URLS[target]}`);
console.log('The website and Blob cache for a short time; check with:');
console.log(`  node scripts/validate-questionnaire.mjs --url ${PUBLIC_URLS[target]}`);
