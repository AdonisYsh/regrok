const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('../engine/node.js');

function values(result) {
  return result.captures.map(c => c.raw);
}

test('fields after free text', async () => {
  const R = await load();
  const ctx = R.open();
  const lines = [
    '2026-03-04T05:06:07Z [error] connection refused, client: 192.0.2.7, server: shop.example.org',
    '2026-03-04T05:06:07Z [error] timeout hit, client: 192.0.2.8, server: shop.example.org',
    '2026-03-04T05:06:07Z [error] disk full now, client: 192.0.2.9, server: shop.example.org',
    '2026-03-04T05:06:07Z [error] memory exhausted badly, client: 192.0.2.10, server: shop.example.org'
  ];
  const out = R.analyze.detect(ctx, lines);
  assert.equal(out.patterns.length, 1);
  assert(out.results.every(r => r !== null));
  const expected = [
    ['connection refused', '192.0.2.7', 'shop.example.org'],
    ['timeout hit', '192.0.2.8', 'shop.example.org'],
    ['disk full now', '192.0.2.9', 'shop.example.org'],
    ['memory exhausted badly', '192.0.2.10', 'shop.example.org']
  ];
  expected.forEach((exp, i) => {
    const vals = values(out.results[i]);
    exp.forEach(v => assert(vals.includes(v)));
  });
  R.grok.dispose(ctx);
});

test('a logger in brackets at the end', async () => {
  const R = await load();
  const ctx = R.open();
  const lines = [
    '[2026-03-04 05:06:07,123] INFO closing session (org.example.Broker)',
    '[2026-03-04 05:06:07,123] INFO idle session closed (com.acme.core.Cleaner)',
    '[2026-03-04 05:06:07,123] INFO session closed now (org.example.Broker)',
    '[2026-03-04 05:06:07,123] INFO idle session gone for good (com.acme.core.Cleaner)'
  ];
  const out = R.analyze.detect(ctx, lines);
  assert.equal(out.patterns.length, 1);
  assert(out.results.every(r => r !== null));
  const expected = [
    ['closing session', 'org.example.Broker'],
    ['idle session closed', 'com.acme.core.Cleaner'],
    ['session closed now', 'org.example.Broker'],
    ['idle session gone for good', 'com.acme.core.Cleaner']
  ];
  expected.forEach((exp, i) => {
    const vals = values(out.results[i]);
    exp.forEach(v => assert(vals.includes(v)));
  });
  R.grok.dispose(ctx);
});

test('words and key=value inside brackets', async () => {
  const R = await load();
  const ctx = R.open();
  const lines = [
    '[2026-03-04 05:06:07,123] INFO [Partition orders-3 broker=2] closing idle session',
    '[2026-03-04 05:06:07,123] INFO [Partition orders-5 broker=7] closing idle session',
    '[2026-03-04 05:06:07,123] INFO [Partition orders-9 broker=1] closing idle session',
    '[2026-03-04 05:06:07,123] INFO [Partition orders-1 broker=4] closing idle session'
  ];
  const out = R.analyze.detect(ctx, lines);
  assert.equal(out.patterns.length, 1);
  assert(out.results.every(r => r !== null));
  const expected = [
    ['orders-3', '2'],
    ['orders-5', '7'],
    ['orders-9', '1'],
    ['orders-1', '4']
  ];
  expected.forEach((exp, i) => {
    const vals = values(out.results[i]);
    exp.forEach(v => assert(vals.includes(v)));
  });
  R.grok.dispose(ctx);
});

test('values stuck together', async () => {
  const R = await load();
  const ctx = R.open();
  const lines = [
    '2026-03-04T05:06:07Z web-1 0/12/3/45 200',
    '2026-03-04T05:06:07Z web-2 1/13/4/56 301',
    '2026-03-04T05:06:07Z web-3 2/14/5/67 404',
    '2026-03-04T05:06:07Z web-4 3/15/6/78 500'
  ];
  const out = R.analyze.detect(ctx, lines);
  assert.equal(out.patterns.length, 1);
  assert(out.results.every(r => r !== null));
  const expected = [
    ['0', '12', '3', '45'],
    ['1', '13', '4', '56'],
    ['2', '14', '5', '67'],
    ['3', '15', '6', '78']
  ];
  expected.forEach((exp, i) => {
    const vals = values(out.results[i]);
    exp.forEach(v => assert(vals.includes(v)));
  });
  R.grok.dispose(ctx);
});

test('a bracket with only punctuation does not crash', async () => {
  const R = await load();
  const ctx = R.open();
  const lines = [
    '2026-03-04T05:06:07Z [**] alarm raised [**]',
    '2026-03-04T05:06:07Z [##] alert fired [##]',
    '2026-03-04T05:06:07Z [!!] warning raised [!!]',
    '2026-03-04T05:06:07Z [%%] event triggered [%%]'
  ];
  const out = R.analyze.detect(ctx, lines);
  assert(Array.isArray(out.patterns));
  R.grok.dispose(ctx);
});

test('a name with signs in it is read the way each product reads it', async () => {
  const R = await load(), p = '%{NUMBER:bytes;long}';
  const ls = R.open(), es = R.open({ target: 'elasticsearch' });
  assert.deepEqual(R.grok.match(ls, p, ['7'])[0].captures.map((c) => [c.field, c.value]), [['bytes', '7']]);
  assert.match(R.grok.checkTypes(ls, p)[0].message, /ignores ";long"/);
  assert.equal(R.fix.suggest(ls, p, ['7']).fixes[0].pattern, '%{NUMBER:bytes:int}');
  assert.throws(() => R.grok.match(es, p, ['7']), /Elasticsearch doesn't read/);
  assert.equal(R.fix.suggest(es, p, ['7']).fixes[0].pattern, '%{NUMBER:bytes:long}');
  assert.equal(R.fix.suggest(ls, '%{WORD:user name}', ['ann']).fixes[0].pattern, '%{WORD:user_name}');
});

test('a pattern that ends in a backslash does not swallow the closing quote', async () => {
  const R = await load();
  const out = R.exporter.logstash({ patterns: ['%{WORD:a} \\\\'], custom: '' }, globalThis.GROK_PATTERN_SETS);
  assert.ok(out.includes('"%{WORD:a} \\\\(?:)"'), out);
});
