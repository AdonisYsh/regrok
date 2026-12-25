// Reads the plain-text case files. The format is described in test/cases/README.md.
'use strict';
const fs = require('fs');
const path = require('path');

function broken(file) {
  return fs.readFileSync(path.join(__dirname, file), 'utf8').split(/\n\s*\n/).map((block) => {
    const c = { lines: [], more: [] };
    for (const row of block.split('\n')) {
      const m = /^(id|kind|broken|fixed|line|more|target): (.*)$/.exec(row);
      if (!m) continue;
      if (m[1] === 'line') c.lines.push(m[2]);
      else if (m[1] === 'more') c.more.push(m[2]);
      else c[m[1]] = m[2];
    }
    return c;
  }).filter((c) => c.id);
}

function logs(file) {
  const out = [];
  let format, line;
  for (const row of fs.readFileSync(path.join(__dirname, file), 'utf8').split('\n')) {
    if (row.startsWith('== ')) out.push(format = { id: row.slice(3).trim(), lines: [] });
    else if (row.startsWith('> ')) format.lines.push(line = { text: row.slice(2), fields: [] });
    else if (row.trim() && !row.startsWith('#')) {
      const i = row.indexOf(': ');
      if (i > 0 && line) line.fields.push({ name: row.slice(0, i), value: row.slice(i + 2) });
    }
  }
  return out;
}

// Why a case can't be used, or null. Applied to every file, so a badly written
// case is dropped by rule and not by someone looking at the score.
function badBroken(R, ctx, c) {
  if (!c.broken || !c.fixed || !c.lines.length) return 'incomplete';
  if (c.broken === c.fixed) return 'broken and fixed are the same';
  const hits = (p, lines) => { try { return R.grok.match(ctx, p, lines); } catch (e) { return null; } };
  const good = hits(c.fixed, c.lines.concat(c.more));
  if (!good || good.some((h) => !h)) return 'the fixed pattern does not match its lines';
  if (R.grok.checkTypes(ctx, c.fixed).length) return 'the fixed pattern has a type the target ignores';
  if (c.kind === 'type') return R.grok.checkTypes(ctx, c.broken).length ? null : 'the type is valid';
  const bad = hits(c.broken, c.lines);
  // A pattern that still matches is only broken if it reads different fields.
  const same = bad && bad.every((h, i) => h && show(h) === show(good[i]));
  return same ? 'the broken pattern works' : null;
}
function badLog(f) {
  if (f.lines.length < 3) return 'too few lines';
  const lost = f.lines.some((l) => !l.fields.length || l.fields.some((x) => !l.text.includes(x.value)));
  return lost ? 'a marked value is not in its line' : null;
}
function show(h) { return JSON.stringify(h.captures.map((c) => [c.field, c.raw])); }

module.exports = { broken, logs, badBroken, badLog, show };
