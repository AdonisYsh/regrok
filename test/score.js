// Prints how well the engine does on the case files: npm run score [-- --show]
// --show lists the misses, for the development cases only.
'use strict';
const load = require('../engine/node.js');
const read = require('./cases/read.js');

const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + '%';

// The first fix is right when it is the same pattern as the marked one, or, for
// changes that can be written several ways, when it reads the same fields from
// every line, including lines the fixer never saw.
function right(R, ctx, c, pattern) {
  if (!pattern) return false;
  if (R.grok.canonical(ctx, pattern) === R.grok.canonical(ctx, c.fixed)) return true;
  if (c.kind === 'name' || c.kind === 'type') return false;
  const all = c.lines.concat(c.more);
  const a = R.grok.match(ctx, pattern, all), b = R.grok.match(ctx, c.fixed, all);
  return a.every((h, i) => h && read.show(h) === read.show(b[i]));
}

function scoreBroken(R, file) {
  const out = { n: 0, first: 0, top3: 0, dropped: [], kinds: {}, misses: [], ms: 0 };
  for (const c of read.broken(file)) {
    const ctx = R.open({ target: c.target });
    const why = read.badBroken(R, ctx, c);
    if (why) { out.dropped.push(c.id + ': ' + why); continue; }
    const t = Date.now();
    const s = R.fix.suggest(ctx, c.broken, c.lines, { ms: 4000 });
    out.ms = Math.max(out.ms, Date.now() - t);
    const ok = s.fixes.map((f) => right(R, ctx, c, f.pattern));
    const k = out.kinds[c.kind] = out.kinds[c.kind] || [0, 0];
    out.n++; k[1]++;
    if (ok[0]) { out.first++; k[0]++; } else out.misses.push({ id: c.id, want: c.fixed, got: s.fixes.slice(0, 3).map((f) => f.pattern), weak: s.weak });
    if (ok.slice(0, 3).includes(true)) out.top3++;
    R.grok.dispose(ctx);
  }
  return out;
}

function scoreLogs(R, file) {
  const out = { n: 0, fields: 0, found: 0, named: 0, matched: 0, lines: 0, chars: 0, swallowed: 0, dropped: [], per: [] };
  for (const f of read.logs(file)) {
    const why = read.badLog(f);
    if (why) { out.dropped.push(f.id + ': ' + why); continue; }
    const ctx = R.open();
    const d = { groups: R.detect.detect(ctx, f.lines.map((l) => l.text)).groups };
    const one = { id: f.id, fields: 0, found: 0, named: 0, patterns: d.groups.map((g) => g.pattern), lost: {} };
    f.lines.forEach((l, i) => {
      const g = d.groups.find((x) => x.lines.includes(i));
      const caps = g ? R.grok.match(ctx, g.pattern, [l.text])[0].captures.slice() : [];
      out.lines++; if (g) out.matched++;
      out.chars += l.text.length;
      const toks = g ? R.parse.tokens(g.pattern) : [];
      caps.forEach((c) => {
        const t = toks.find((x) => x.field === c.field);
        if (t && R.pick.catchAll(t.name)) out.swallowed += c.raw.length;
      });
      l.fields.forEach((x) => {
        one.fields++;
        let k = caps.findIndex((c) => c.raw === x.value && c.field === x.name);
        if (k < 0) k = caps.findIndex((c) => c.raw === x.value);
        if (k < 0) { one.lost[x.name] = x.value; return; }
        one.found++;
        if (caps[k].field === x.name) one.named++;
        caps.splice(k, 1);
      });
    });
    out.n++;
    ['fields', 'found', 'named'].forEach((k) => { out[k] += one[k]; });
    out.per.push(one);
    R.grok.dispose(ctx);
  }
  return out;
}

async function main() {
  const R = await load();
  const show = process.argv.includes('--show');
  const report = {};
  const BROKEN = { dev: 'development', forum: 'from forum questions', holdout: 'held back' };
  for (const set of Object.keys(BROKEN)) {
    const b = scoreBroken(R, 'broken.' + set + '.txt');
    console.log(`\nBroken patterns, ${BROKEN[set]}: ${b.n} cases` + (b.dropped.length ? ` (${b.dropped.length} unusable, left out)` : ''));
    console.log(`  right fix first   ${pct(b.first, b.n)}  (${b.first}/${b.n})`);
    console.log(`  in the top three  ${pct(b.top3, b.n)}  (${b.top3}/${b.n})`);
    if (set === 'dev') console.log('  by kind           ' + Object.entries(b.kinds).map(([k, v]) => `${k} ${v[0]}/${v[1]}`).join(', '));
    console.log(`  slowest           ${b.ms} ms`);
    if (set === 'dev') b.dropped.forEach((d) => console.log('  unusable: ' + d));
    if (show && set !== 'holdout') b.misses.forEach((m) => console.log(`  MISS ${m.id}${m.weak ? ' (weak)' : ''}\n    want ${m.want}\n    got  ${m.got.join('\n         ')}`));
    report[set] = b;
  }
  if (!R.detect) return report;
  for (const set of ['dev', 'holdout']) {
    const l = await scoreLogs(R, 'logs.' + set + '.txt');
    console.log(`\nLogs, ${set === 'dev' ? 'development' : 'held back'}: ${l.n} formats, ${l.lines} lines` + (l.dropped.length ? ` (${l.dropped.length} unusable, left out)` : ''));
    console.log(`  fields found      ${pct(l.found, l.fields)}  (${l.found}/${l.fields})`);
    console.log(`  with that name    ${pct(l.named, l.fields)}`);
    console.log(`  lines matched     ${pct(l.matched, l.lines)}`);
    console.log(`  text in catch-all ${pct(l.swallowed, l.chars)}`);
    if (set === 'dev') l.per.forEach((f) => console.log(`    ${f.id.padEnd(20)} ${pct(f.found, f.fields).padStart(4)}` + (show && set === 'dev' ? '  lost ' + JSON.stringify(f.lost) + '\n      ' + f.patterns.join('\n      ') : '')));
    if (set === 'dev') l.dropped.forEach((d) => console.log('  unusable: ' + d));
    report['logs.' + set] = l;
  }
  return report;
}

module.exports = { main, scoreBroken, scoreLogs };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
