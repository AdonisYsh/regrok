// Runs every export in the real Logstash and Elasticsearch and compares each
// field with what this tool shows. Needs Docker and about 3 GB of images:
//   npm run test:docker                       DOCKER="sudo docker" if you need sudo
// The result is also kept in docker.log.
//   npm run test:docker -- --dry              builds everything, starts nothing
//   STACK=8.19.26 npm run test:docker         another version
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const load = require('../engine/node.js');
const read = require('./cases/read.js');
const { logs } = require('./generate.js');

const STACK = process.env.STACK || '9.5.8';
const [bin, ...pre] = (process.env.DOCKER || 'docker').split(' ');

// Things the sample formats don't cover.
const EXTRA = [
  { id: 'message', patterns: ['^%{LOGLEVEL:level}: %{GREEDYDATA:message}$'], lines: ['WARN: disk "sda" is 91% full', "ERROR: can't open C:\\temp\\x"] },
  { id: 'quotes', patterns: ['^"%{DATA:a}" \'%{DATA:b}\' \\[%{INT:n:int}\\] \\\\ %{NUMBER:f:float}$'], lines: ['"x y" \'z\' [12] \\ 1.5'] },
  { id: 'inline', patterns: ['^(?<code>[A-Z]{2}\\d+) (?<left>\\w+)(?: (?<right>\\w+))?$'], lines: ['AB12 one two', 'CD3 one'] },
  { id: 'custom', patterns: ['^%{ORDER:order} %{WORD:state}$'], custom: 'ORDER ORD-%{DIGITS}\nDIGITS [0-9]{3,}', lines: ['ORD-1234 paid', 'ORD-999 sent'] },
  { id: 'two', patterns: ['^A %{INT:n:int}$', '^B %{WORD:w}$'], lines: ['A 5', 'B five', 'A 6'] },
  { id: 'apache', patterns: ['^%{COMBINEDAPACHELOG}$'], lines: ['203.0.113.9 - ann [04/Mar/2026:05:06:07 +0000] "GET /a HTTP/1.1" 200 512 "https://example.com/" "Mozilla/5.0"'] },
  { id: 'apache-old', set: 'legacy', patterns: ['^%{COMBINEDAPACHELOG}$'], lines: ['203.0.113.9 - ann [04/Mar/2026:05:06:07 +0000] "GET /a HTTP/1.1" 200 512 "https://example.com/" "Mozilla/5.0"'] },
  { id: 'backslash', patterns: ['^%{WORD:a} \\\\ %{INT:n:int}$'], lines: ['x \\ 5'] },
  { id: 'big', patterns: ['^%{NUMBER:epoch:float} %{INT:account:int}$'], lines: ['1772600767.125 224650563828'] },
  { id: 'miss', patterns: ['^%{INT:n:int}$'], lines: ['7', 'seven'] }
];

const plain = (name) => name.replace(/^\[(.*)\]$/, '$1').replace(/\]\[/g, '.');
function flat(o, at = '', out = {}) {
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, at + k + '.', out); else out[at + k] = v;
  }
  return out;
}
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

function jobs(R) {
  const list = [];
  const add = (j) => {
    const job = { set: 'ecs-v1', custom: '', ecs: false, ...j };
    const ctx = R.open({ set: job.set, custom: job.custom });
    const text = R.analyze.exports(ctx, job, job.lines, globalThis.GROK_PATTERN_SETS);
    const real = R.open({ set: job.set, custom: job.custom, target: 'elasticsearch' });
    const expect = R.analyze.match(real, JSON.parse(text.elasticsearch).processors[0].grok.patterns, job.lines).results
      .map((r) => r && Object.fromEntries(r.captures.map((c) => [plain(c.field), c.value])));
    R.grok.dispose(real);
    list.push({ id: job.id, lines: job.lines, expect, logstash: text.logstash, elasticsearch: text.elasticsearch });
    if (text.dissect) list.push({ id: job.id + '-dissect', lines: job.lines, expect, logstash: text.dissect.logstash, elasticsearch: text.dissect.elasticsearch });
    R.grok.dispose(ctx);
  };
  EXTRA.forEach(add);
  read.logs('logs.dev.txt').forEach((f) => {
    const lines = f.lines.map((l) => l.text), ctx = R.open(), patterns = R.analyze.detect(ctx, lines).patterns;
    R.grok.dispose(ctx);
    add({ id: f.id, patterns, lines });
    add({ id: f.id + '-ecs', patterns, lines, ecs: true });
  });
  logs(5).forEach((f) => {
    const lines = f.lines.map((l) => l.text), ctx = R.open(), patterns = R.analyze.detect(ctx, lines).patterns;
    R.grok.dispose(ctx);
    add({ id: 'made-' + f.id, patterns, lines });
  });
  return list;
}

function check(where, job, i, got, ok, bad) {
  const want = job.expect[i];
  if (want ? got && same(want, got) : !got) ok.push(1);
  else bad.push(`${where} ${job.id}, line ${i + 1}: ${job.lines[i]}\n    this tool: ${JSON.stringify(want)}\n    ${where}: ${JSON.stringify(got)}`);
}

function logstashConfig(list) {
  const body = list.map((j) => `  if [regrok_job] == "${j.id}" {\n${j.logstash.replace(/^filter \{\n/, '').replace(/\n\}\n$/, '')}\n  }`).join('\n');
  return `input { stdin { codec => json_lines } }\nfilter {\n  mutate { remove_field => ["event"] }\n${body}\n}\noutput { stdout { codec => json_lines } }\n`;
}

async function logstash(list, dir, ok, bad) {
  const input = list.flatMap((j) => j.lines.map((message, i) => JSON.stringify({ message, regrok_job: j.id, regrok_line: i }))).join('\n') + '\n';
  const out = await new Promise((resolve, reject) => {
    const p = spawn(bin, [...pre, 'run', '--rm', '-i', '-v', dir + ':/regrok:ro', 'logstash:' + STACK, '-f', '/regrok/all.conf', '--log.level', 'error']);
    let text = '', err = '';
    p.stdout.on('data', (d) => { text += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code ? reject(new Error('Logstash stopped with ' + code + '\n' + (err + text).slice(-3000))) : resolve(text)));
    p.stdin.end(input);
  });
  const events = out.split('\n').filter((l) => l.startsWith('{') && l.includes('"regrok_job"')).map((l) => JSON.parse(l));
  for (const job of list) {
    job.lines.forEach((line, i) => {
      const e = events.find((x) => x.regrok_job === job.id && x.regrok_line === i);
      if (!e) { bad.push(`Logstash ${job.id}, line ${i + 1}: no event came back`); return; }
      const missed = (e.tags || []).some((t) => /failure/.test(t));
      ['@timestamp', '@version', 'tags', 'regrok_job', 'regrok_line'].forEach((k) => delete e[k]);
      if (job.expect[i] && !('message' in job.expect[i])) delete e.message;
      const got = flat(e);
      delete got['host.hostname']; // set by the input, like on a real server
      check('Logstash', job, i, missed ? null : got, ok, bad);
    });
  }
}

async function elasticsearch(list, ok, bad) {
  const docker = (...a) => {
    const r = spawnSync(bin, [...pre, ...a], { encoding: 'utf8' });
    if (r.status) throw new Error((r.stderr || String(r.error)).slice(-2000));
    return r.stdout.trim();
  };
  const id = docker('run', '-d', '--rm', '-p', '127.0.0.1::9200', '-e', 'discovery.type=single-node', '-e', 'xpack.security.enabled=false', '-e', 'ES_JAVA_OPTS=-Xms512m -Xmx512m', 'elasticsearch:' + STACK);
  try {
    const url = 'http://' + docker('port', id, '9200/tcp').split('\n')[0];
    for (let n = 0; ; n++) {
      try { if ((await fetch(url + '/_cluster/health')).ok) break; } catch (e) { /* still starting */ }
      if (n > 90) throw new Error('Elasticsearch did not start\n' + docker('logs', '--tail', '20', id));
      await new Promise((r) => setTimeout(r, 1000));
    }
    for (const job of list) {
      const res = await fetch(url + '/_ingest/pipeline/_simulate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pipeline: JSON.parse(job.elasticsearch), docs: job.lines.map((message) => ({ _source: { message } })) })
      });
      const data = await res.json();
      if (!res.ok) { bad.push(`Elasticsearch ${job.id}: ${JSON.stringify(data.error).slice(0, 500)}`); continue; }
      data.docs.forEach((d, i) => {
        const got = d.doc ? flat(d.doc._source) : null;
        if (got && job.expect[i] && !('message' in job.expect[i])) delete got.message;
        check('Elasticsearch', job, i, got, ok, bad);
      });
    }
  } finally { docker('stop', id); }
}

// With the terminal attached, so a password prompt and download progress show.
function ask(...args) {
  const r = spawnSync(bin, [...pre, ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${[bin, ...pre, ...args].join(' ')} didn't work.` + (r.error ? ' ' + r.error.message : ''));
}

async function main() {
  const R = await load();
  const list = jobs(R), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regrok-')), ok = [], bad = [];
  fs.writeFileSync(path.join(dir, 'all.conf'), logstashConfig(list));
  fs.chmodSync(dir, 0o755); // the container runs as another user
  const lines = list.reduce((n, j) => n + j.lines.length, 0);
  console.log(`${list.length} exports, ${lines} lines, in ${dir}`);
  if (process.argv.includes('--dry')) return;
  ask('info', '--format', 'Docker {{.ServerVersion}}');
  ['logstash:', 'elasticsearch:'].forEach((image) => ask('pull', image + STACK));
  console.log('Running both. This takes a minute or two.');
  const runs = await Promise.allSettled([logstash(list, dir, ok, bad), elasticsearch(list, ok, bad)]);
  runs.filter((r) => r.status === 'rejected').forEach((r) => bad.push(r.reason.message));
  const report = bad.map((b) => 'WRONG ' + b).concat(`${ok.length} of ${2 * lines} checks agree, version ${STACK}`).join('\n');
  console.log(report);
  fs.writeFileSync(path.join(__dirname, '..', 'docker.log'), report + '\n');
  fs.rmSync(dir, { recursive: true });
  process.exitCode = bad.length ? 1 : 0;
}
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
