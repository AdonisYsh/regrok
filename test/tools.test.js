// Everything around matching: fixing, detecting, sorting, editing, exporting.
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../engine/node.js');

let R, sets;
test.before(async () => { R = await load(); sets = globalThis.GROK_PATTERN_SETS; });
const read = (text, as, opts) => R.analyze.read(R.open, opts || {}, text, as);
const fields = (r) => r && Object.fromEntries(r.captures.map((c) => [c.field, c.value]));

// ---- fixing

test('the four fixes from the plan come first, with a reason', () => {
  const cases = [
    ['^%{IP:ip} - %{USER:u} \\[%{HTTPDATE:t}\\] "%{WORD:m} %{URIPATH:p}" %{INT:s}$', '1.2.3.4 - bob [10/Oct/2000:13:55:36 -0700] "GET /a?b=1" 200', 'URIPATHPARAM:p'],
    ['^%{IP:ip} %{WORD:v} %{INT:ms}ms$', '10.0.0.1 GET 12.5ms', 'NUMBER:ms'],
    ['^%{WORD:host} %{LOGLEVEL:l} %{GREEDYDATA:m}$', 'web-01 INFO up', 'HOSTNAME:host'],
    ['^%{TIMESTAMP_ISO8601:t} %{WORD:l}$', '10/Oct/2000:13:55:36 -0700 INFO', 'HTTPDATE:t']
  ];
  for (const [pattern, line, want] of cases) {
    const s = R.fix.suggest(R.open(), pattern, [line]);
    assert.ok(s.fixes[0].pattern.includes(want), want + ' in ' + s.fixes[0].pattern);
    assert.equal(s.before, 0);
    assert.equal(s.fixes[0].after, 1);
  }
});
test('no good fix is reported as no fix', () => {
  const s = R.fix.suggest(R.open(), '^%{IP:ip} %{UUID:id} %{MAC:mac}$', ['the quick brown fox jumps over it all']);
  assert.deepEqual(s.fixes, []);
});
test('a pattern that works is not changed', () => {
  const s = R.fix.suggest(R.open(), '^%{IP:ip}$', ['10.0.0.1']);
  assert.equal(s.broken, false);
  assert.deepEqual(s.fixes, []);
});
test('the search stops at its time limit', () => {
  const t = Date.now();
  R.fix.suggest(R.open(), '^%{DATA:a} %{DATA:b} %{DATA:c} %{UUID:d} %{MAC:e}$', Array(200).fill('a b c d e f g h i j k l m n o p'), { ms: 300 });
  assert.ok(Date.now() - t < 1500);
});
test('a fix is judged on every line, not only the failing one', () => {
  const s = R.fix.suggest(R.open(), '^%{WORD:m} %{INT:n}$', ['GET 1', 'PUT 2.5', 'GET 3']);
  assert.equal(s.before, 2);
  assert.equal(s.fixes[0].after, 3);
});

// ---- detecting

test('constant values become fields, not fixed text', () => {
  const m = read('2026-03-04T05:06:07Z INFO web-01 cache warm\n2026-03-04T05:06:08Z INFO web-01 queue empty now\n').match;
  assert.equal(m.patterns.length, 1);
  assert.deepEqual(fields(m.results[0]), { timestamp: '2026-03-04T05:06:07Z', level: 'INFO', host: 'web-01', message: 'cache warm' });
  assert.ok(!/INFO|web/.test(m.patterns[0]));
});
test('one line is enough', () => {
  const m = read('10.0.0.1 - - [04/Mar/2026:05:06:07 +0000] "GET / HTTP/1.1" 200 12 "-" "curl/8"').match;
  assert.equal(fields(m.results[0]).status, 200);
});
test('different formats in one paste get their own patterns', () => {
  const m = read('Mar  4 05:06:07 a sshd[1]: hi\n2026-03-04 05:06:07|INFO|x|ok\nMar  4 05:06:08 a cron[2]: yo\n2026-03-04 05:06:08|WARN|y|no\n').match;
  assert.equal(m.matched, 4);
  assert.equal(m.patterns.length, 2);
});
test('JSON lines are recognised', () => {
  assert.equal(read('{"a":1}\n{"a":2}').match.json, true);
});
test('a stack trace belongs to the line above it', () => {
  const r = read('2026-03-04 05:06:07,123 ERROR [main] com.a.b.App - failed\njava.lang.X: y\n\tat com.a.b.App.run(App.java:1)\nCaused by: z\n2026-03-04 05:06:08,123 INFO [main] com.a.b.App - ok');
  assert.equal(r.lines.length, 3);
  assert.equal(r.lines[1].extra.length, 2);
});
test('nothing breaks on odd input', () => {
  for (const t of ['', ' ', '\n\n', '-', '|||', '===', '"', '[', 'a', '\u0000\u0001', '%', '%{', '💥 💥', '(((((', '\\', 'a=b=c=d', '[]', ',,,,,', ' - - - '.repeat(50)]) {
    const r = read(t, 'logs');
    if (r.match) assert.equal(r.match.total, r.lines.length, JSON.stringify(t));
  }
});
test('several thousand lines are read in reasonable time', () => {
  const lines = Array.from({ length: 5000 }, (x, i) => `2026-03-04T05:06:07Z INFO web-0${i % 9} request GET /item/${i} 200 ${i % 50}ms`);
  const t = Date.now(), r = read(lines.join('\n'));
  assert.equal(r.match.matched, 5000);
  assert.ok(Date.now() - t < 5000, Date.now() - t + ' ms');
});

// ---- sorting the paste

test('a paste is told apart', () => {
  assert.equal(read('10.0.0.1 GET /a').kind, 'logs');
  assert.equal(read('%{IP:ip} %{WORD:m}').kind, 'pattern');
  assert.equal(read('^%{IP:ip} %{WORD:m}$\n10.0.0.1 GET\n10.0.0.2 PUT').kind, 'both');
  assert.equal(read('  \n ').kind, 'empty');
});
test('a pattern is taken out of its config', () => {
  const ls = R.sort.sort('filter {\n  grok {\n    match => { "message" => "%{IP:ip} \\"%{WORD:m}\\"" }\n  }\n}\n10.0.0.1 "GET"');
  assert.deepEqual(ls.patterns, ['%{IP:ip} "%{WORD:m}"']);
  assert.equal(ls.logs.trim(), '10.0.0.1 "GET"');
  const es = R.sort.sort('{"processors":[{"grok":{"field":"message","patterns":["\\\\[%{IP:ip}\\\\]"]}}]}');
  assert.deepEqual(es.patterns, ['\\[%{IP:ip}\\]']);
});
test('a custom pattern pasted next to its use is picked up', () => {
  const r = read('ORDERID ORD-[0-9]+\n%{ORDERID:order} %{WORD:s}\nORD-12 ok');
  assert.deepEqual(fields(r.match.results[0]), { order: 'ORD-12', s: 'ok' });
});
test('the person can overrule the sorting', () => {
  assert.equal(read('saw %{IP:ip} in the docs').kind, 'pattern');
  assert.equal(read('saw %{IP:ip} in the docs', 'logs').kind, 'logs');
  assert.equal(R.sort.sort('^\\d+ \\w+ .*$').sure, false);
});
test('a pattern that cannot be read still gets a fix', () => {
  const r = read('^[%{HTTPDATE:t} %{WORD:w}$\n[10/Oct/2000:13:55:36 -0700 up');
  assert.match(r.error, /no matching/);
  assert.equal(r.fix.fixes[0].after, 1);
});

// ---- editing

test('fields can be renamed, typed and dropped', () => {
  const p = '^%{IP:ip} (?<who>\\w+) %{INT:n:int}$';
  assert.equal(R.edit.rename(p, 'ip', 'client'), '^%{IP:client} (?<who>\\w+) %{INT:n:int}$');
  assert.equal(R.edit.rename(p, 'who', 'user'), '^%{IP:ip} (?<user>\\w+) %{INT:n:int}$');
  assert.equal(R.edit.setType(p, 'n', ''), '^%{IP:ip} (?<who>\\w+) %{INT:n}$');
  assert.equal(R.edit.drop(R.edit.drop(p, 'who'), 'ip'), '^%{IP} (?:\\w+) %{INT:n:int}$');
  assert.equal(R.edit.setPattern(p, 'ip', 'IPORHOST'), '^%{IPORHOST:ip} (?<who>\\w+) %{INT:n:int}$');
  assert.match(R.edit.nameProblem(p, 'ip', 'who'), /already/);
  assert.match(R.edit.nameProblem(p, 'ip', 'a b}'), /letters/);
  assert.equal(R.edit.nameProblem(p, 'ip', '[source][ip]'), null);
});

// ---- explaining

test('a pattern is explained piece by piece', () => {
  const x = R.analyze.explain(R.open(), ['^%{IP:ip} (?:\\[%{INT:pid:int}\\])? %{NOPE:x}'])[0].pieces;
  assert.deepEqual(x.map((p) => p.say), ['the start of the line', 'an IP address', 'a space', 'if it is there', 'a space', 'there is no pattern called NOPE']);
  assert.equal(x[3].inside[1].say, 'a whole number, kept as a whole number');
});

// ---- exporting

test('Logstash export', () => {
  const s = R.exporter.logstash({ patterns: ['^"%{MYP:a}" %{GREEDYDATA:message}'], custom: 'MYP \\d+\nOTHER x', set: 'ecs-v1' }, sets);
  assert.match(s, /match => \{ "message" => '\^"%\{MYP:a\}" %\{GREEDYDATA:message\}' \}/);
  assert.match(s, /"MYP" => "\\d\+"/);
  assert.match(s, /overwrite => \["message"\]/);
  assert.ok(!/OTHER/.test(s));
});
test('Elasticsearch export is valid JSON with escaped backslashes', () => {
  const s = JSON.parse(R.exporter.elasticsearch({ patterns: ['\\[%{IP:client_ip}\\]'], custom: '', set: 'ecs-v1', ecs: true }, sets));
  assert.deepEqual(s.processors[0].grok.patterns, ['\\[%{IP:source.ip}\\]']);
});
test('Dissect is offered only when it reads the same', () => {
  const ctx = R.open(), go = (p, lines) => R.exporter.dissect(p, lines, R.grok.match(ctx, p, lines));
  assert.equal(go('^%{SYSLOGTIMESTAMP:ts} %{HOSTNAME:h} %{GREEDYDATA:m}', ['Mar 14 05:06:07 web up now']).pattern, '%{ts} %{+ts} %{+ts} %{h} %{m}');
  assert.equal(go('^%{IP:ip}(?: %{INT:n})?$', ['10.0.0.1 2']), null);
  assert.equal(go('^%{WORD:l}\\s+%{WORD:b}$', ['a   b', 'c d']).pattern, '%{l->} %{b}');
  assert.equal(go('^(?<ts>%{YEAR}/%{MONTHNUM}/%{MONTHDAY} %{TIME}) %{WORD:l}$', ['2026/03/04 05:06:07 up']).pattern, '%{ts} %{+ts} %{l}');
  assert.equal(go('^(?<all>%{WORD:a} %{WORD:b})$', ['x y']), null, 'a would be lost');
  assert.equal(go('^"%{WORD:a}" \'%{WORD:b}\'$', ['"x" \'y\'']), null, 'Logstash has no way to write both quotes');
});
test('exports use ECS names in Dissect, and wide numbers in Elasticsearch', () => {
  const lines = ['224650563828 0.5 10.0.0.1'], job = { patterns: ['^%{INT:account:int} %{NUMBER:took:float} %{IP:client_ip}$'], set: 'ecs-v1', custom: '', ecs: true };
  const x = R.analyze.exports(R.open(), job, lines, sets), es = JSON.parse(x.dissect.elasticsearch).processors;
  assert.equal(JSON.parse(x.elasticsearch).processors[0].grok.patterns[0], '^%{INT:account:long} %{NUMBER:took:double} %{IP:source.ip}$');
  assert.equal(es[0].dissect.pattern, '%{account} %{took} %{source.ip}');
  assert.deepEqual(es.slice(1).map((p) => p.convert.type), ['long', 'double']);
  assert.match(x.logstash, /account:int\} %\{NUMBER:took:float\} %\{IP:\[source\]\[ip\]\}/);
  assert.match(x.dissect.logstash, /%\{\[source\]\[ip\]\}/);
});

test('an export names the pattern set when nested patterns depend on it', async () => {
  const R = await require('../engine/node.js')();
  const sets = globalThis.GROK_PATTERN_SETS;
  const out = (p, set, custom = '') => R.exporter.logstash({ patterns: [p], set, custom }, sets);
  assert.match(out('^%{COMBINEDAPACHELOG}$', 'legacy'), /ecs_compatibility => disabled/);
  assert.match(out('^%{COMBINEDAPACHELOG}$', 'ecs-v1'), /ecs_compatibility => v1/);
  assert.match(out('^%{MINE}$', 'legacy', 'MINE x %{COMBINEDAPACHELOG}'), /ecs_compatibility => disabled/);
  assert.doesNotMatch(out('^%{IP:ip} %{MINE:x}$', 'ecs-v1', 'MINE a|b'), /ecs_compatibility/);
});

test('a Logstash export may overwrite fields that inputs set', async () => {
  const R = await require('../engine/node.js')();
  const out = R.exporter.logstash({ patterns: ['^%{HOSTNAME:host} %{WORD:w} %{GREEDYDATA:message}$'], set: 'ecs-v1', custom: '' }, globalThis.GROK_PATTERN_SETS);
  assert.match(out, /overwrite => \["message", "host"\]/);
});

test('a Java exception and its stack stay with the log line above', async () => {
  const R = await require('../engine/node.js')();
  const s = R.lines.split('10:00 ERROR boom\njava.lang.IllegalStateException: no\n\tat a.B.c(B.java:5)\nCaused by: x.YError\n\tat a.B.d(B.java:9)\n10:01 INFO fine\njava.io.IOException: only a line');
  assert.deepEqual(s.lines.map((l) => [l.text, l.extra.length]), [['10:00 ERROR boom', 4], ['10:01 INFO fine', 0], ['java.io.IOException: only a line', 0]]);
});

test('a repeated character between other text is read, not a crash', async () => {
  const R = await require('../engine/node.js')();
  const ctx = R.open();
  assert.deepEqual(R.parse.steps('^xa+b%{INT:n}$').map((s) => s.kind), ['atom', 'lit', 'atom', 'lit', 'tok', 'atom']);
  const lines = ['xaab 1.5'], fix = R.fix.suggest(ctx, '^xa+b %{INT:n}$', lines);
  assert.equal(fix.fixes[0].pattern, '^xa+b %{NUMBER:n}$');
  const hits = R.grok.match(ctx, fix.fixes[0].pattern, lines);
  assert.equal(R.exporter.dissect(fix.fixes[0].pattern, lines, hits), null);
});

test('doubled backslashes, as copied from JSON, are recognised', async () => {
  const R = await require('../engine/node.js')();
  const s = R.fix.suggest(R.open(), '^%{IP:ip}\\\\s+\\\\[%{WORD:v}\\\\]$', ['1.2.3.4  [ab]', '1.2.3.5 [cd]']);
  assert.equal(s.fixes[0].pattern, '^%{IP:ip}\\s+\\[%{WORD:v}\\]$');
  assert.match(s.fixes[0].edits[0], /written twice/);
  const kept = R.fix.suggest(R.open(), '^%{WORD:a}\\\\%{INT:b}$', ['x\\1.5']);
  assert.equal(kept.fixes[0].pattern, '^%{WORD:a}\\\\%{NUMBER:b}$');
});
