// Junk into every call the page makes. Nothing may throw anything but a readable
// grok error, and nothing may hang. FUZZ=5000 runs more rounds.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../engine/node.js');
const { maker } = require('./generate.js');

const ROUNDS = Number(process.env.FUZZ) || 60;
const BITS = ['%{', '}', '%{WORD:a}', '%{IP:ip}', '%{NOPE:x}', '%{INT:n:int}', '%{DATA:__proto__}', '%{WORD:constructor}', '%{constructor}', '%{WORD:[a][b]}', '%{GREEDYDATA:m}', '(?<x>', '(?<a.b>\\d+)', '(?i)', '(?:', '[', ']', '\\[', '\\', '\\\\', '(', ')', '{', '|', '^', '$', '*', '+', '?', '{2,}', '\\1', '\\k<x>',
  ' ', '  ', '\t', '"', "'", '“', '-', ':', '=', ',', ';', '/', '#', '<', '>', '<script>', '__proto__=1', 'constructor=2', 'toString', 'a=b', 'k="v w"', '[**]', '***', '10.0.0.1', '10.0.0.1:80', '::1', '0', '-1', '1e9', '99999999999999999999', '12:30:01', '2026-03-04T05:06:07Z', 'Mar  4 05:06:07', 'ERROR', 'Error:', 'GET /x HTTP/1.1',
  '{"a":1}', '\0', '\u001b[31m', '\u202e', '\ud800', '😀', 'é', '日本語', '\r', '\u2028', 'at com.x.Y(Z.java:1)', 'x'.repeat(300), 'WORD \\w+', 'word', 'user'];

const junk = (k, most) => Array.from({ length: k.n(0, most) }, () => k.of(BITS) + k.of(['', '', ' '])).join('');

// Runs one call. A grok error is a proper answer; anything else is a bug.
function attempt(name, input, run, slowest) {
  const t = Date.now();
  try { run(); } catch (e) {
    if (!e.isGrokError) assert.fail(`${name}: ${e.stack.split('\n').slice(0, 4).join('\n')}\ninput ${JSON.stringify(input).slice(0, 900)}`);
    assert.ok(e.message.length > 5, name + ' gave an empty message');
  }
  const ms = Date.now() - t;
  if (ms > slowest.ms) Object.assign(slowest, { ms, name, input: JSON.stringify(input).slice(0, 600) });
}

test('junk never crashes the engine', async () => {
  const R = await load(), k = maker(Number(process.env.SEED) || 7), slowest = { ms: 0 };
  const sets = globalThis.GROK_PATTERN_SETS;
  for (let i = 0; i < ROUNDS; i++) {
    const lines = Array.from({ length: k.n(1, 5) }, () => junk(k, 9)), pattern = junk(k, 7) || '%{WORD:a}', text = lines.join('\n');
    const opts = { target: k.of(['logstash', 'elasticsearch']) }, ctx = R.open(opts);
    attempt('read', text, () => R.analyze.read(R.open, opts, text), slowest);
    attempt('read both', [pattern, text], () => R.analyze.read(R.open, opts, pattern + '\n\n' + text, 'both'), slowest);
    attempt('detect', lines, () => R.analyze.detect(ctx, lines), slowest);
    attempt('match', [pattern, lines], () => R.analyze.match(ctx, [pattern], lines), slowest);
    attempt('fix', [pattern, lines], () => R.analyze.fix(ctx, [pattern], lines), slowest);
    attempt('explain', pattern, () => R.analyze.explain(ctx, [pattern]), slowest);
    attempt('exports', [pattern, lines], () => R.analyze.exports(ctx, { patterns: [pattern], custom: '', source: 'message' }, lines, sets), slowest);
    attempt('custom', pattern, () => R.grok.dispose(R.open({ custom: 'MINE ' + pattern })), slowest);
    R.grok.dispose(ctx);
  }
  assert.equal({}.a, undefined, 'a field name reached Object.prototype');
  assert.deepEqual(Object.keys(Object.prototype), []);
  assert.ok(slowest.ms < 9000, `${slowest.name} took ${slowest.ms} ms: ${slowest.input}`);
  if (process.env.FUZZ) console.log('slowest', slowest);
});

const KINDS = 'ip ip6 port int dec pid status hex16 hex32 uuid mac method path host url name user email file agent words lower level pad5level pad6 stream jclass epochms'.split(' ');
const DATES = 'isospace isocomma isoz isonano isooffset pyoffset ngdate httpdate hapdate sysdate klogdate suridate binddate ctime isosp timems reddate apdate'.split(' ');
const WRAPS = [['', ''], ['', ''], ['[', ']'], ['(', ')'], ['"', '"'], ['<', '>'], ['', ':'], ['', ','], ['K=', ''], ['key="', '"'], ['id:', ''], ['[pid ', ']'], ['', '/{int}'], ['{name}:', ''], ['$', '']];

test('a made-up format is always read, and new lines nearly always', async () => {
  const R = await load();
  let fresh = 0, total = 0;
  for (let i = 0; i < 100; i++) {
    const k = maker(9000 + i);
    let format = k.of(['{D}', '[{D}]', '<{pri}>{D}', 'x']).replace('D', k.of(DATES));
    for (let n = k.n(2, 8); n--;) { const w = k.of(WRAPS); format += k.of([' ', ' ', '  ']) + w[0] + '{' + k.of(KINDS) + '}' + w[1]; }
    const make = (n) => Array.from({ length: n }, () => k.line(format).text), ctx = R.open(), out = R.analyze.detect(ctx, make(12));
    assert.equal(out.matched, 12, format + '\n' + out.patterns.join('\n'));
    fresh += R.analyze.match(ctx, out.patterns, make(20)).matched; total += 20;
    R.grok.dispose(ctx);
  }
  assert.ok(fresh / total > 0.98, `${fresh} of ${total} new lines`);
});
