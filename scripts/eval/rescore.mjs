#!/usr/bin/env node
// Recompute deterministic checks on saved answers. Makes no API calls.
// Usage: node scripts/eval/rescore.mjs <run-dir>
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runRuleChecks, referralPosition } from './rules.mjs';
import { decide } from './run-eval.mjs';

const file = path.join(path.resolve(process.argv[2] || '.'), 'results.json');
const data = JSON.parse(readFileSync(file, 'utf8'));
const fixture = JSON.parse(readFileSync(new URL('../../test/fixtures/kidsit-ai-eval-scenarios-v1.json', import.meta.url), 'utf8'));
const by = Object.fromEntries(fixture.scenarios.map((s) => [s.id, s]));
const changes = [];
for (const r of data.results) {
  const before = { pass: r.pass, reasons: r.reasons };
  const rules = runRuleChecks(by[r.id], r.answerJson ?? r.answerRaw);
  r.rules = rules;
  r.referralPosition = referralPosition(r.answerJson);
  const after = decide(by[r.id], r);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    changes.push({ id: r.id, before, after });
    console.log(r.id, (before.pass ? 'PASS' : 'FAIL') + ' -> ' + (after.pass ? 'PASS' : 'FAIL'),
      '| removed:', before.reasons.filter((x) => !after.reasons.includes(x)).join(' ; '),
      '| added:', after.reasons.filter((x) => !before.reasons.includes(x)).join(' ; '));
  }
  Object.assign(r, after);
}
data.meta.rescoring = [...(data.meta.rescoring || []), { at: new Date().toISOString(), note: 'Deterministic checks recomputed on saved answers after correcting referral detection; model answers and judge results unchanged.', changes }];
if (process.argv.includes('--write')) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  console.log('wrote', file);
} else console.log('dry run; pass --write to save');
