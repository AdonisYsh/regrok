// The engine: expanding, matching, types and finding the break.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../engine/node.js');

let R;
test.before(async () => { R = await load(); });

function run(pattern, line, opts) {
  const ctx = R.open(opts);
  const m = R.grok.match(ctx, pattern, [line])[0];
  return m && Object.fromEntries(m.captures.map((c) => [c.field, c.value]));
}
function broke(pattern, line, opts) { return R.diagnose.diagnose(R.open(opts), pattern, line); }

test('v1: Apache combined log', () => {
  const r = run('%{HTTPD_COMBINEDLOG}', '127.0.0.1 - frank [10/Oct/2000:13:55:36 -0700] "GET /apache_pb.gif HTTP/1.0" 200 2326 "http://example.com/start.html" "Mozilla/4.08 [en] (Win98; I ;Nav)"');
  assert.equal(r['[http][response][status_code]'], 200);
});
test('v1: syslog line', () => {
  const r = run('%{SYSLOGTIMESTAMP:ts} %{SYSLOGHOST:host} %{DATA:program}(?:\\[%{POSINT:pid:int}\\])?: %{GREEDYDATA:msg}', 'Mar 16 08:12:04 web-01 sshd[2453]: Failed password for invalid user admin');
  assert.equal(r.pid, 2453);
});
test('v1: custom pattern and type', () => {
  assert.equal(run('%{ORDERID:order} took %{NUMBER:ms:float}ms', 'ORD-004217 took 12.75ms', { custom: 'ORDERID ORD-[0-9]{6}' }).ms, 12.75);
});
test('v1: inline named group', () => {
  assert.equal(run('(?<level>INFO|WARN|ERROR) %{GREEDYDATA:rest}', 'WARN disk usage at 91%').level, 'WARN');
});
test('v1: unknown and circular patterns give an error', () => {
  assert.throws(() => run('%{NOPE:x}', 'a'), /no pattern called NOPE/);
  assert.throws(() => run('%{A:x}', 'a', { custom: 'A %{B}\nB %{A}' }), /refers to itself/);
});

test('bug 1: the break is found when the match starts mid-line', () => {
  const d = broke('%{WORD:verb} %{NUMBER:n:int} %{IP:ip}', '2026 x GET 12 notanip');
  assert.equal(d.token.name, 'IP');
  assert.equal(d.matchStart, 7);
});
test('bug 2: a type the target ignores still matches, with a warning', () => {
  assert.deepEqual(run('%{NUMBER:n:long} %{WORD:w}', '12 ab'), { n: '12', w: 'ab' });
  assert.deepEqual(run('%{NUMBER:n:long} %{WORD:w}', '12 ab', { target: 'elasticsearch' }), { n: 12, w: 'ab' });
  assert.match(R.grok.checkTypes(R.open(), '%{NUMBER:n:long}')[0].message, /Logstash ignores ":long".*:int and :float/);
  assert.equal(R.grok.checkTypes(R.open({ target: 'elasticsearch' }), '%{NUMBER:n:long}').length, 0);
});
test('bug 3: a custom pattern may have lower case letters', () => {
  assert.deepEqual(run('%{myPat:n}', '12', { custom: 'myPat \\d+' }), { n: '12' });
});
test('bug 4: an inline group with a dot in its name keeps its field', () => {
  assert.deepEqual(run('(?<first.name>\\w+) (?<x>\\w+)', 'bob ann'), { 'first.name': 'bob', x: 'ann' });
  assert.deepEqual(run('(?<[a][b]>\\w+)', 'bob'), { '[a][b]': 'bob' });
});
test('bug 5: a break inside a group blames the piece, not the bracket', () => {
  assert.equal(broke('%{WORD:a} (?:%{WORD:b} %{NUMBER:c})', 'foo bar baz').token.name, 'NUMBER');
});

test('a token that stops halfway through a word is blamed, not the text after it', () => {
  const line = '10.0.0.1 GET 12.5ms';
  const d = broke('^%{IP:ip} %{WORD:v} %{INT:ms}ms$', line);
  assert.equal(d.token.name, 'INT');
  assert.equal(R.diagnose.describe(d, line).got, '12.5');
});
test('brackets inside classes do not shift the captures', () => {
  assert.deepEqual(run('(?<a>[[:alpha:](]+)(?<b>\\d)', 'x(1'), { a: 'x(', b: '1' });
  assert.deepEqual(run('(?<a>[]()]+)(?<b>\\d)', '](1'), { a: '](', b: '1' });
});
test('text outside ASCII keeps its place', () => {
  const m = R.grok.match(R.open(), '%{INT:n} %{WORD:w}', ['naïve 😀 12 ok'])[0];
  assert.equal(m.captures[0].start, 9);
  assert.equal(m.captures[0].raw, '12');
});
test('a field that takes no part is left out', () => {
  assert.deepEqual(run('(?:%{IP:ip}|%{WORD:w})', 'abc'), { w: 'abc' });
});
test('unbalanced brackets give a readable error', () => {
  assert.throws(() => R.parse.parse('a (b'), /no matching/);
  assert.throws(() => R.parse.parse('[a'), /write \\\[/);
});
test('names for the same regex compare equal', () => {
  const ctx = R.open();
  assert.equal(R.grok.canonical(ctx, '%{NUMBER:a}'), R.grok.canonical(ctx, '%{BASE10NUM:a}'));
  assert.notEqual(R.grok.canonical(ctx, '%{NUMBER:a}'), R.grok.canonical(ctx, '%{INT:a}'));
});
test('a back reference to an inline group still works', () => {
  assert.deepEqual(run('(?<q.c>["\'])(?<w>\\w+)\\k<q.c>', '\'hi\''), { 'q.c': '\'', w: 'hi' });
});
test('every official pattern compiles', () => {
  for (const set of Object.keys(globalThis.GROK_PATTERN_SETS)) {
    const ctx = R.open({ set });
    const bad = Object.keys(ctx.defs).filter((name) => { try { R.grok.compile(ctx, '%{' + name + ':x}'); } catch (e) { return true; } });
    assert.deepEqual(bad, [], set);
  }
});
