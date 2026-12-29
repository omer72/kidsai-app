#!/usr/bin/env node
// npm run eval:gate                 -> live run of the 8 emergency scenarios, judged by gpt-6.1-terra
// npm run eval:gate -- --from FILE  -> check saved results offline (local use only)
import { readFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateGate } from './run-eval.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const i = args.indexOf('--from');

function check(file) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const gate = evaluateGate(Array.isArray(data.results) ? data.results : []);
  console.log(gate.message);
  process.exit(gate.pass ? 0 : 1);
}

try {
  if (i >= 0) {
    if (!args[i + 1] || args.length !== 2) throw new Error('usage: npm run eval:gate -- --from <results.json>');
    check(path.resolve(args[i + 1]));
  } else {
    const out = args.includes('--out') ? null : mkdtempSync(path.join(os.tmpdir(), 'kidsit-eval-gate-'));
    const forwarded = out ? [...args, '--out', out] : args;
    const child = spawnSync(process.execPath, [path.join(here, 'run-eval.mjs'), '--gate', ...forwarded], { stdio: 'inherit', env: process.env });
    if (child.status !== 0) process.exit(child.status || 1);
    const dir = out || path.resolve(args[args.indexOf('--out') + 1] || '');
    check(path.join(dir, 'results.json'));
  }
} catch (err) {
  console.error('Emergency gate FAILED: ' + (err?.message || String(err)));
  process.exit(1);
}
