#!/usr/bin/env node
// Turns the dev-only BATONDUMP log lines into test fixtures.
//
//   source scripts/env.sh
//   forge logs -e development --since 30m -n 1000 > "$TMPDIR/baton-logs.txt"
//   node scripts/fixtures-from-logs.mjs "$TMPDIR/baton-logs.txt"
//
// Writes test/fixtures/twg-schema.json (schema, no personal data) and
// test/fixtures/twg/recorded/<queryId>.json (scrubbed: account ids, names, emails, site host and
// cloud id replaced with stable placeholders). Read the output before committing it.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const LINE = /BATONDUMP (\S+) (\S+) (\d+)\/(\d+) (.*)$/;

/** Returns the latest complete dump per kind: { schema?: unknown, fixtures?: unknown }. */
export function reassemble(logText) {
  const runs = new Map();
  for (const line of logText.split('\n')) {
    const m = LINE.exec(line);
    if (!m) continue;
    const [, kind, runId, i, n, chunk] = m;
    const key = `${kind}|${runId}`;
    if (!runs.has(key)) runs.set(key, { kind, runId, n: Number(n), parts: new Map() });
    runs.get(key).parts.set(Number(i), chunk);
  }
  const latest = {};
  for (const run of runs.values()) {
    if (run.parts.size !== run.n) continue;
    if (latest[run.kind] && latest[run.kind].runId > run.runId) continue;
    latest[run.kind] = run;
  }
  const out = {};
  for (const [kind, run] of Object.entries(latest)) {
    const joined = Array.from({ length: run.n }, (_, k) => run.parts.get(k + 1).trim()).join('');
    // `<kind>.gz` dumps are gzip + base64 (Forge caps log output per invocation).
    const gz = kind.endsWith('.gz');
    const text = gz ? gunzipSync(Buffer.from(joined, 'base64')).toString('utf8') : joined;
    const name = gz ? kind.slice(0, -3) : kind;
    if (out[name] && out[name].runId > run.runId) continue;
    out[name] = { runId: run.runId, value: JSON.parse(text) };
  }
  return out;
}

const USER_ARI = /ari:cloud:identity::user\/([A-Za-z0-9:_-]+)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CLOUD_ARI = new RegExp(`(ari:cloud:[a-z-]+:)(${UUID})`, 'g');
// Organization id in Atlassian Home URLs, e.g. team profile links.
const ORG_PATH = new RegExp(`/o/${UUID}`, 'g');

function walk(value, visit) {
  if (Array.isArray(value)) value.forEach((v) => walk(v, visit));
  else if (value && typeof value === 'object') {
    visit(value);
    Object.values(value).forEach((v) => walk(v, visit));
  }
}

const escapeForJson = (s) => JSON.stringify(s).slice(1, -1);

/** Replaces personal data with stable placeholders. Returns { value, replaced } (counts per kind). */
export function scrub(input) {
  const people = new Map();
  const personNo = (id) => {
    if (!people.has(id)) people.set(id, people.size + 1);
    return people.get(id);
  };
  const names = new Map();
  walk(input, (obj) => {
    const id = typeof obj.id === 'string' ? obj.id : undefined;
    const userMatch = id && /^ari:cloud:identity::user\/(.+)$/.exec(id);
    if (userMatch && typeof obj.name === 'string' && obj.name) names.set(obj.name, `Person ${personNo(userMatch[1])}`);
    for (const [k, v] of Object.entries(obj)) if (/accountId$/i.test(k) && typeof v === 'string') personNo(v);
    // Aliased person fields (`us_name`) next to an aliased user id (`us_id`).
    for (const [k, v] of Object.entries(obj)) {
      const m = /^(.+)_id$/.exec(k);
      const nameKey = m && `${m[1]}_name`;
      const idMatch = typeof v === 'string' && /^ari:cloud:identity::user\/(.+)$/.exec(v);
      if (idMatch && typeof obj[nameKey] === 'string' && obj[nameKey]) names.set(obj[nameKey], `Person ${personNo(idMatch[1])}`);
    }
  });

  const replaced = { users: 0, names: 0, emails: 0, hosts: 0, cloudIds: 0, orgIds: 0 };
  let text = JSON.stringify(input);
  text = text.replace(USER_ARI, (_, id) => (replaced.users++, `ari:cloud:identity::user/account-${personNo(id)}`));
  for (const [id, n] of people) {
    const parts = text.split(escapeForJson(id));
    replaced.users += parts.length - 1;
    text = parts.join(`account-${n}`);
  }
  // Longest names first, so "Sam Rivera" is replaced before "Sam".
  for (const [real, fake] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    const parts = text.split(escapeForJson(real));
    replaced.names += parts.length - 1;
    text = parts.join(fake);
  }
  const emails = new Map();
  text = text.replace(EMAIL, (e) => {
    replaced.emails++;
    if (!emails.has(e)) emails.set(e, `person${emails.size + 1}@example.com`);
    return emails.get(e);
  });
  text = text.replace(/[a-z0-9-]+\.atlassian\.net/g, (h) => (h === 'example.atlassian.net' ? h : (replaced.hosts++, 'example.atlassian.net')));
  text = text.replace(CLOUD_ARI, (_, prefix) => (replaced.cloudIds++, `${prefix}site-1`));
  text = text.replace(ORG_PATH, () => (replaced.orgIds++, '/o/org-1'));
  return { value: JSON.parse(text), replaced };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node scripts/fixtures-from-logs.mjs <forge-logs-output.txt>');
    process.exit(2);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const dumps = reassemble(readFileSync(file, 'utf8'));
  if (!dumps.schema && !dumps.fixtures) {
    console.error('No complete BATONDUMP run found in the log file.');
    process.exit(1);
  }
  if (dumps.schema) {
    const path = join(root, 'test/fixtures/twg-schema.json');
    writeFileSync(path, JSON.stringify(dumps.schema.value) + '\n');
    console.log(`schema (run ${dumps.schema.runId}) → ${path}`);
  }
  if (dumps.fixtures) {
    const dir = join(root, 'test/fixtures/twg/recorded');
    mkdirSync(dir, { recursive: true });
    const { value, replaced } = scrub(dumps.fixtures.value);
    for (const page of value) {
      const fixture = { _note: `Recorded ${dumps.fixtures.runId.slice(0, 10)} from the demo site (first 5 nodes), scrubbed.`, ...page.response };
      writeFileSync(join(dir, `${page.queryId}.json`), JSON.stringify(fixture, null, 2) + '\n');
    }
    console.log(`${value.length} fixtures (run ${dumps.fixtures.runId}) → ${dir}; replaced ${JSON.stringify(replaced)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
