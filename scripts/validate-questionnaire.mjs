#!/usr/bin/env node
// Validates a questionnaire JSON file before it is uploaded.
//   npm run questionnaire:validate                       bundled file
//   npm run questionnaire:validate -- path/to/file.json
//   node scripts/validate-questionnaire.mjs --url https://...   a published copy (GET only)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateQuestionnaire, listQuestions, listScreens } from '../src/questionnaire/validate.js';

const args = process.argv.slice(2);
let doc;
let label;
try {
  if (args[0] === '--url') {
    if (!/^https:\/\//.test(args[1] || '')) throw new Error('--url needs an https URL');
    label = args[1];
    const res = await fetch(label, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`GET ${label} returned ${res.status}`);
    doc = JSON.parse(await res.text());
  } else {
    label = resolve(args[0] || 'src/questionnaire/questionnaire.json');
    doc = JSON.parse(readFileSync(label, 'utf8'));
  }
} catch (err) {
  console.error(`INVALID: ${err.message}`);
  process.exit(1);
}

const { ok, errors } = validateQuestionnaire(doc);
if (!ok) {
  console.error(`INVALID: ${label}`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`OK: ${label}`);
console.log(`  schema ${doc.schema}, version ${doc.version}, ${doc.sections.length} sections, ${listQuestions(doc).length} questions, ${listScreens(doc).length} screens`);
