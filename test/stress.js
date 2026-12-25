// npm run stress [-- --show] [seed]: many formats, many lines, many broken patterns.
'use strict';
const os = require('os');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const load = require('../engine/node.js');
const { logs, maker } = require('./generate.js');
const { breaks } = require('./mutate.js');

const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + '%';
const show = process.argv.includes('--show'), seed = Number(process.argv.find((a) => /^\d+$/.test(a))) || 1;
const read = (hits) => JSON.stringify(hits.map((h) => h && h.captures.map((c) => [c.field, c.raw])));

function detection(R, file, show) {
  const all = { lines: 0, matched: 0, fields: 0, found: 0, slow: 0 }, seen = logs(12, seed, file), fresh = logs(200, seed + 500, file), rows = [];
  seen.forEach((f, i) => {
    const ctx = R.open(), t = Date.now(), patterns = R.analyze.detect(ctx, f.lines.map((l) => l.text)).patterns;
    all.slow = Math.max(all.slow, Date.now() - t);
    const hits = R.analyze.match(ctx, patterns, fresh[i].lines.map((l) => l.text)).results, one = { fields: 0, found: 0, matched: 0, lost: {} };
    fresh[i].lines.forEach((l, n) => {
      if (hits[n]) one.matched++;
      const have = hits[n] ? hits[n].captures.map((c) => c.raw) : [];
      l.fields.forEach((x) => { one.fields++; const at = have.indexOf(x.value); if (at >= 0) { one.found++; have.splice(at, 1); } else if (hits[n]) one.lost[x.name] = (one.lost[x.name] || 0) + 1; });
    });
    all.lines += 200; all.matched += one.matched; all.fields += one.fields; all.found += one.found;
    rows.push({ id: f.id, one, patterns, miss: fresh[i].lines.find((l, n) => !hits[n]) });
    R.grok.dispose(ctx);
  });
  console.log(`Learned from 12 lines, tried on 200 new ones, ${seen.length} formats\n  new lines matched ${pct(all.matched, all.lines)}\n  fields found      ${pct(all.found, all.fields)}\n  slowest           ${all.slow} ms`);
  if (show) rows.forEach((r) => console.log(`  ${r.id.padEnd(14)} lines ${pct(r.one.matched, 200).padStart(4)}  fields ${pct(r.one.found, r.one.fields).padStart(4)}  ${JSON.stringify(r.one.lost)}\n     ${r.patterns.join('\n     ')}${r.miss ? '\n   ! ' + r.miss.text : ''}`));
  return rows;
}

// The formats are shared out over threads: this is by far the slowest part.
async function repair(rows, file, show) {
  const jobs = rows.map((r) => r.patterns[0]), n = Math.min(6, os.availableParallelism());
  const parts = await Promise.all(Array.from({ length: n }, (_, at) => new Promise((done, fail) => new Worker(__filename, { workerData: { jobs, file, at, n, seed } }).on('message', done).on('error', fail))));
  const tally = {}, slow = Math.max(...parts.map((p) => p.slow));
  Object.keys(breaks).forEach((b) => { tally[b] = [0, 1, 2].map((i) => parts.reduce((a, p) => a + (p.tally[b] || [0, 0, 0])[i], 0)); });
  if (show) parts.forEach((p) => p.misses.forEach((m) => console.log(m)));
  const sum = Object.values(tally).reduce((a, k) => a.map((x, i) => x + k[i]), [0, 0, 0]);
  console.log(`Broken on purpose: ${sum[2]} patterns\n  right fix first   ${pct(sum[0], sum[2])}\n  in the top three  ${pct(sum[1], sum[2])}\n  slowest           ${slow} ms`);
  Object.entries(tally).forEach(([b, k]) => console.log(`    ${b.padEnd(21)} ${pct(k[0], k[2]).padStart(4)}  (${k[0]}/${k[2]})`));
}
function repairSome(R, { jobs, file, at, n, seed }) {
  const misses = [], tally = {}, fresh = logs(40, seed + 900, file), given = logs(4, seed + 700, file);
  let slow = 0;
  jobs.forEach((good, i) => {
    if (i % n !== at) return;
    const pick = maker(seed + i), ctx = R.open(), of = (list) => (list.length ? pick.of(list) : undefined);
    // Judge only on lines the original reads, so its own gaps don't count here.
    const works = (list) => !good ? [] : list.map((l) => l.text).filter((l) => R.grok.match(ctx, good, [l])[0]), lines = works(given[i].lines), later = works(fresh[i].lines);
    if (good && lines.length) for (const [name, brk] of Object.entries(breaks)) {
      const bad = brk(good, of), k = tally[name] = tally[name] || [0, 0, 0];
      if (!bad || bad === good) continue;
      let still = false;
      try { still = read(R.grok.match(ctx, bad, later)) === read(R.grok.match(ctx, good, later)); } catch (e) { /* broken, as meant */ }
      if (still) continue;
      const t = Date.now(), fix = R.fix.suggest(ctx, bad, lines, { ms: 4000 });
      slow = Math.max(slow, Date.now() - t);
      // A field that was left out has no name to get back: the others must read as before.
      const kept = R.parse.tokens(bad).map((x) => x.field), same = (hits) => read(name === 'field left out' ? hits.map((h) => h && { captures: h.captures.filter((c) => kept.includes(c.field)) }) : hits);
      const right = fix.fixes.slice(0, 3).map((f) => same(R.grok.match(ctx, f.pattern, later)) === same(R.grok.match(ctx, good, later)));
      k[2]++; if (right[0]) k[0]++; if (right.includes(true)) k[1]++;
      if (!right[0]) misses.push(`  MISS ${name}, ${given[i].id}\n    was  ${good}\n    bad  ${bad}\n    got  ${fix.fixes.slice(0, 2).map((f) => f.pattern).join('\n         ') || 'nothing'}`);
    }
    R.grok.dispose(ctx);
  });
  return { tally, slow, misses };
}
async function main() {
  const R = await load(), part = process.argv.find((a) => /^--(?:tuned|holdout)$/.test(a));
  if (part !== '--holdout') await repair(detection(R, 'formats.txt', show), 'formats.txt', show);
  if (part === '--tuned') return;
  // Totals only: these formats show whether the engine copes with what it wasn't tuned on.
  console.log('\nHeld back'); await repair(detection(R, 'formats.holdout.txt'), 'formats.holdout.txt');
}
if (!isMainThread) load().then((R) => parentPort.postMessage(repairSome(R, workerData)));
else if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
