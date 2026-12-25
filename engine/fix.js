/*
 * fix.js: repairs a pattern that misses some lines.
 *
 * Find the break, try small changes around it, run each one on the lines, and
 * rank what works. When one change is not enough, build on the most promising
 * ones. Everything returned has been run on every line.
 */
(function (R) {
  'use strict';

  var MAX_EDITS = 3;
  var BEAM = 5;            // how many partial repairs to build on
  var BREAKS = 3;          // different breaks to look at in one round
  var WEAK = 60;           // a change this costly is a guess, not a fix
  var WEAK_TOTAL = 75;     // and so are several that add up to this
  var P = function () { return R.parse; };

  function visible(s) { return s === ' ' ? 'a space' : s === '\t' ? 'a tab' : '"' + s.replace(/\t/g, '\\t') + '"'; }

  // ---- candidate changes: { pattern, kind, cost, why } ---------------------

  function splice(src, start, end, text) { return src.slice(0, start) + text + src.slice(end); }

  function swaps(ctx, src, d, line) {
    var out = [], near = tokensNear(d, 1);
    var names = Object.keys(ctx.defs).filter(function (n) { return ctx.defs[n].src === 'grok-patterns' && R.pick.common(n) === n; })
      .concat(Object.keys(ctx.custom));
    var got = R.diagnose.describe(d, line).got;
    near.forEach(function (t) {
      names.forEach(function (name) {
        if (name === t.name) return;
        var type = t.type;
        if (type === 'int' && name === 'NUMBER') type = 'float';
        var here = t === d.piece, next = d.steps[d.steps.indexOf(t) + 1];
        // Up to a quote, bracket or bar, DATA is what people use, not a last resort.
        var closed = name === 'DATA' && next && next.kind === 'lit' && /^[^\s\w]/.test(next.value);
        out.push({
          kind: 'name', token: t, to: name,
          pattern: splice(src, t.start, t.bodyEnd, P().tokenText(name, t.field, type)),
          cost: ctx.custom[name] ? 25 : closed ? 41 + (here ? 0 : 12) : R.pick.cost(name, t.field, t.name) + (here ? 0 : 12),
          why: '`' + t.name + '` doesn\'t accept ' + (here && got ? '`' + got + '`' : 'this text') + '. `' + name + '` does.'
        });
      });
    });
    return out;
  }

  // Tokens within `reach` of the break, nearest first.
  function tokensNear(d, reach) {
    var list = [], before = 0, after = 0, i;
    if (d.steps[d.blame].kind === 'tok') list.push(d.steps[d.blame]);
    for (i = d.blame - 1; i >= 0 && before < reach; i--) if (d.steps[i].kind === 'tok') { list.push(d.steps[i]); before++; }
    for (i = d.blame + 1; i < d.steps.length && after < reach; i++) if (d.steps[i].kind === 'tok') { list.push(d.steps[i]); after++; }
    return list;
  }

  function near(d, before, after) {
    return {
      from: d.steps[Math.max(0, d.blame - before)].start,
      to: d.steps[Math.min(d.steps.length - 1, Math.max(d.fail, d.blame) + after)].end
    };
  }

  // Characters that mean something in a pattern but look like plain log text.
  function escapes(src, nodes, lines) {
    var out = [];
    // Only worth a try when the log really has that character.
    function inLog(ch) { return lines.some(function (l) { return l.indexOf(ch) >= 0; }); }
    function add(edits, what) {
      var text = src;
      edits.sort(function (a, b) { return b[0] - a[0]; }).forEach(function (e) { text = splice(text, e[0], e[1], e[2]); });
      out.push({ kind: 'escape', pattern: text, cost: 4, why: 'The ' + what + ' in the log ' + (/ and /.test(what) ? 'are' : 'is') + ' plain text, so the pattern needs a backslash before ' + (/ and /.test(what) ? 'them.' : 'it.') });
    }
    function walk(tree) {
      if (tree.bars.length && inLog('|')) add(tree.bars.map(function (b) { return [b, b + 1, '\\|']; }), '`|`');
      tree.alts.forEach(function (seq) {
        seq.forEach(function (n) {
          if (n.kind === 'class' && inLog('[')) add([[n.start, n.start + 1, '\\['], [n.bodyEnd - 1, n.bodyEnd, '\\]']], '`[` and `]`');
          if (n.kind === 'group') {
            if (n.open === '(' && inLog('(')) add([[n.start, n.start + 1, '\\('], [n.bodyEnd - 1, n.bodyEnd, '\\)']], '`(` and `)`');
            walk(n);
          }
          if (n.kind === 'atom' && /^[$^]$/.test(src.slice(n.start, n.bodyEnd)) && inLog(src[n.start])) add([[n.start, n.start, '\\']], '`' + src[n.start] + '`');
          if (n.q && /^[?*+]/.test(n.q) && inLog(n.q[0])) add([[n.bodyEnd, n.bodyEnd, '\\']], '`' + n.q[0] + '`');
        });
      });
    }
    walk(nodes);
    return out;
  }

  // A pattern copied out of JSON has every backslash twice.
  function doubled(src, lines) {
    if (src.indexOf('\\\\') < 0 || lines.some(function (l) { return l.indexOf('\\') >= 0; })) return [];
    return [{ kind: 'escape', pattern: src.replace(/\\\\/g, '\\'), cost: 2, why: 'Every backslash is written twice, as in JSON. A pattern needs only one.' }];
  }

  // Patterns with one unbalanced bracket cannot be parsed at all.
  function unbalanced(src) {
    var out = [];
    for (var i = 0; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; }
      if ('[]()'.indexOf(src[i]) < 0) continue;
      out.push({ kind: 'escape', pattern: splice(src, i, i, '\\'), cost: 4, why: 'The `' + src[i] + '` in the log is plain text, so the pattern needs a backslash before it.' });
    }
    return out;
  }

  // "%{INT:pid " without its closing bracket is plain text to grok.
  function unclosed(src) {
    var out = [], re = /%\{\w+(?::(?:[\w@-]+(?:\.[\w@-]+)*|(?:\[[\w@.-]+\])+)){0,2}/g, m;
    while ((m = re.exec(src))) {
      if (src[re.lastIndex] === '}') continue;
      out.push({ kind: 'text', pattern: splice(src, re.lastIndex, re.lastIndex, '}'), cost: 2, why: '`' + m[0] + '` is missing its closing `}`.' });
    }
    return out;
  }

  // "%{INT:bytes;long}" or "%{WORD:user name}": more than a name before the "}".
  function oddNames(ctx, src) {
    var allowed = R.grok.TYPES[ctx.target], why = null;
    var out = src.replace(R.parse.tokenRe('g'), function (all, name, field, type) {
      if (!/[^\w@.[\]-]/.test(field || '')) return all;
      var m = /^([\w@.[\]-]+)\s*[;,|]\s*(int|integer|long|short|float|double|boolean)$/.exec(field);
      if (!m) {
        why = why || 'A field name can\'t have spaces or signs in it.';
        return P().tokenText(name, R.fields.clean(field), type);
      }
      why = 'The type goes after a colon, as in `%{INT:bytes:int}`.';
      return P().tokenText(name, m[1], allowed.indexOf(m[2]) >= 0 ? m[2] : /^(?:float|double)$/.test(m[2]) ? 'float' : m[2] === 'boolean' ? null : 'int');
    });
    return why ? [{ kind: 'type', pattern: out, cost: 2, why: why }] : [];
  }

  function spacing(src, d) {
    var out = [], w = near(d, 2, 2), re = /(?:\\t|[ \t])+/g, m;
    while ((m = re.exec(src))) {
      if (m.index < w.from - 1 || m.index > w.to || src[re.lastIndex] === '+' || src[re.lastIndex] === '*' || src[m.index - 1] === '\\') continue;
      out.push({ kind: 'spacing', pattern: splice(src, m.index, re.lastIndex, '\\s+'), cost: 7, why: 'The amount of space varies between these fields. `\\s+` accepts any amount.' });
      out.push({ kind: 'spacing', pattern: splice(src, m.index, re.lastIndex, '\\s*'), cost: 13, why: 'There isn\'t always a space here. `\\s*` accepts none, one or several.' });
    }
    // Two fields with nothing between them.
    for (var i = 1; i < d.steps.length; i++) {
      var a = d.steps[i - 1], b = d.steps[i];
      if (a.kind !== 'tok' || b.kind !== 'tok' || b.start < w.from || a.end > w.to) continue;
      out.push({ kind: 'spacing', pattern: splice(src, b.start, b.start, ' '), cost: 6, why: 'The log has a space between `' + (a.field || a.name) + '` and `' + (b.field || b.name) + '`.' });
    }
    if (out.length > 2) {
      out.push({ kind: 'spacing', pattern: src.replace(/(?:\\t|[ \t])+(?![+*?{])/g, '\\s+'), cost: 12, why: 'The amount of space varies between the fields. `\\s+` accepts any amount.' });
    }
    return out;
  }

  // A field nobody wrote down: a value and a space the pattern jumps over.
  function extras(ctx, src, d, lines) {
    var out = [], w = near(d, 3, 2), re = / (?=[%(\\"-])/g, m;
    while ((m = re.exec(src))) {
      var at = m.index + 1;
      if (at < w.from || at > w.to || src[m.index - 1] === '\\') continue;
      var hits = run(ctx, splice(src, at, at, '(?<extra_piece>\\S+) '), lines), values = [];
      if (!hits) continue;
      hits.forEach(function (h) { if (h) h.captures.forEach(function (c) { if (c.field === 'extra_piece') values.push(c.raw); }); });
      if (!values.length) continue;
      var name = R.pick.forValues(values) || 'NOTSPACE';
      out.push({ kind: 'text', cost: 30 + R.pick.cost(name) / 10, pattern: splice(src, at, at, '%{' + name + '} '), why: 'The log has an extra piece here, `' + values[0].slice(0, 40) + '`, which the pattern doesn\'t mention.' });
    }
    return out;
  }

  function optionals(src, d, line) {
    var w = near(d, 2, 5), points = [], seen = {};
    d.steps.forEach(function (s) {
      if (s.end < w.from || s.start > w.to || /^[\^$]$/.test(s.text)) return;
      points.push(s.start, s.end);
      (s.nodes || []).forEach(function (n) { if (n.kind === 'space' || !/[A-Za-z0-9]/.test(n.ch)) points.push(n.start, n.end); });
    });
    points = points.filter(function (p) { return !seen[p] && (seen[p] = 1); }).sort(function (a, b) { return a - b; });
    // The words of this piece are in the line, so the piece isn't missing.
    function skipped(part) {
      return (part.replace(/%\{[^}]*\}/g, ' ').match(/[A-Za-z]{2,}/g) || []).some(function (x) { return line.indexOf(x) >= 0; });
    }
    var out = [];
    points.forEach(function (a) {
      points.forEach(function (b) {
        if (b <= a) return;
        var part = src.slice(a, b), toks = P().tokens(part);
        if (toks.length > 3 || !/[^\s\\]/.test(part) || /^\(\?:.*\)\?$/.test(part)) return;
        try { if (P().parse(part).alts.length > 1) return; } catch (e) { return; }
        var names = toks.map(function (t) { return t.field || t.name; });
        // Taking one separator with the piece reads best: (?: \[%{DATA:x}\])?
        var lead = /^(?:\s|\\s\+)/.test(part), trail = /(?:\s|\\s\+)$/.test(part);
        out.push({
          kind: 'optional', pattern: splice(src, a, b, '(?:' + part + ')?'),
          cost: 20 + (toks.length > 1 ? 4 * (toks.length - 1) : 0) + (lead === trail ? 3 : 0) + (toks.length ? 0 : 15) + (skipped(part) ? 25 : 0) + part.length / 100,
          why: (names.length ? '`' + names.join('` and `') + '`' : visible(part)) + (names.length > 1 ? ' aren\'t' : ' isn\'t') + ' in every line, so ' + (names.length > 1 ? 'they are' : 'it is') + ' now optional.'
        });
      });
    });
    return out;
  }

  function orders(src, d) {
    var toks = d.steps.filter(function (s) { return s.kind === 'tok'; }), out = [];
    var w = near(d, 3, 3);
    for (var i = 0; i + 1 < toks.length; i++) {
      for (var k = i + 1; k <= i + 2 && k < toks.length; k++) {
        var a = toks[i], b = toks[k];
        if (b.end < w.from || a.start > w.to || a.name === b.name) continue;
        out.push({
          kind: 'order', cost: 11 + 4 * (k - i - 1) + (R.pick.catchAll(a.name) || R.pick.catchAll(b.name) ? 20 : 0),
          pattern: splice(splice(src, b.start, b.end, a.text), a.start, a.end, b.text),
          why: '`' + (b.field || b.name) + '` comes before `' + (a.field || a.name) + '` in the log.'
        });
      }
    }
    return out;
  }

  // The plain text between two fields differs from what the log has there.
  function literals(src, d, line) {
    var out = [], step = d.steps[d.fail], next = d.steps[d.fail + 1];
    if (step.kind === 'lit' && next && d.matchEnd < line.length) {
      var m = /^[^A-Za-z0-9]+/.exec(line.slice(d.matchEnd));
      if (m && m[0] !== step.value) {
        out.push({
          kind: 'text', cost: 17, pattern: splice(src, step.start, step.end, P().escapeText(m[0])),
          why: 'The log has ' + visible(m[0]) + ' here, not ' + visible(step.value) + '.'
        });
      }
    }
    if (d.resume < d.steps.length && d.resumeAt > d.matchEnd && d.resume <= d.fail) {
      var gap = line.slice(d.matchEnd, d.resumeAt), at = d.steps[d.resume].start;
      if (gap.length <= 60 && !/[A-Za-z0-9]/.test(gap)) {
        out.push({ kind: 'text', cost: 18, pattern: splice(src, at, at, P().escapeText(gap)), why: 'The log has ' + visible(gap) + ' here, which the pattern skips.' });
      } else if (gap.length <= 200) {
        var core = gap.trim(), name = core && R.pick.forValues([core]);
        if (name && !/\s/.test(core)) {
          var i = gap.indexOf(core);
          out.push({
            kind: 'text', cost: 44, pattern: splice(src, at, at, P().escapeText(gap.slice(0, i)) + '%{' + name + '}' + P().escapeText(gap.slice(i + core.length))),
            why: 'The log has an extra piece here, `' + core.slice(0, 40) + '`, which the pattern doesn\'t mention.'
          });
        }
      }
    }
    var end = d.steps[d.steps.length - 1];
    if (end.text === '$' && d.fail === d.steps.length - 1 && /^\s+$/.test(line.slice(d.matchEnd))) {
      out.push({ kind: 'spacing', cost: 9, pattern: splice(src, end.start, end.end, '\\s*$'), why: 'The lines end with extra space.' });
    }
    return out;
  }

  function editDistance(a, b) {
    var row = [], i, j;
    for (j = 0; j <= b.length; j++) row[j] = j;
    for (i = 1; i <= a.length; i++) {
      var prev = row[0]; row[0] = i;
      for (j = 1; j <= b.length; j++) {
        var keep = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = keep;
      }
    }
    return row[b.length];
  }

  function unknownNames(ctx, src) {
    var bad = P().tokens(src).filter(function (t) { return R.grok.lookup(ctx, t.name) === null; })[0];
    if (!bad) return [];
    var up = bad.name.toUpperCase();
    return Object.keys(ctx.defs).concat(Object.keys(ctx.custom)).filter(function (n) { return R.pick.common(n) === n; }).map(function (n) {
      var far = editDistance(up, n.toUpperCase()), near = far / Math.max(up.length, n.length);
      var related = n.indexOf(up) >= 0 || up.indexOf(n) >= 0;
      return {
        kind: 'name', to: n, pattern: splice(src, bad.start, bad.end, P().tokenText(n, bad.field, bad.type)),
        // Spelled almost the same: that is what was meant, however rare it is.
        cost: far <= 2 && near < 0.4 ? 2 + far : R.pick.cost(n, bad.field) + (related ? 0 : 10),
        why: 'There is no pattern called `' + bad.name + '`. `' + n + '` ' + (far <= 2 ? 'is the correct name.' : 'accepts this text.')
      };
    }).filter(function (c) { return c.cost < R.pick.cost('DATA'); });
  }

  // The text a field holds, to choose between whole number and decimal.
  function types(ctx, src, lines) {
    var bad = R.grok.checkTypes(ctx, src);
    if (!bad.length) return null;
    var hits = R.grok.match(ctx, src, lines), toks = P().tokens(src), text = src, notes = [];
    bad.slice().reverse().forEach(function (b) {
      var values = [];
      hits.forEach(function (h) { if (h) h.captures.forEach(function (c) { if (c.field === b.field) values.push(c.raw); }); });
      var allowed = R.grok.TYPES[ctx.target], type = null, t = toks[b.token];
      var decimal = values.some(function (v) { return /^[+-]?\d*\.\d+$/.test(v); });
      var number = values.length ? values.every(function (v) { return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(v); }) : /int|long|num|short|float|double|dec|real/i.test(b.type);
      if (number) type = decimal || (!values.length && /float|double|dec|real/i.test(b.type)) || (/float|double|dec|real/i.test(b.type) && t.name === 'NUMBER') ? 'float' : 'int';
      if (/^bool/i.test(b.type) && allowed.indexOf('boolean') >= 0) type = 'boolean';
      text = splice(text, t.start, t.end, P().tokenText(t.name, t.field, type));
      notes.unshift(b.message + (type ? ' Use `:' + type + '`.' : ' Leave the type out.'));
    });
    return { kind: 'type', pattern: text, cost: 3, why: notes.join(' ') };
  }

  // ---- search --------------------------------------------------------------

  function run(ctx, pattern, lines) {
    try { return R.grok.match(ctx, pattern, lines); } catch (e) { return null; }
  }
  function count(hits) { return hits ? hits.filter(Boolean).length : 0; }

  // Parts of the pattern that cannot mean what was written, even if it matches.
  function suspicious(src, lines) {
    var tree;
    try { tree = P().parse(src); } catch (e) { return null; }
    if (tree.alts.length > 1 && lines.some(function (l) { return l.indexOf('|') >= 0; }) && P().tokens(src).length > 1) return 'bars';
    var odd = false;
    (function walk(t) {
      t.alts.forEach(function (s) { s.forEach(function (n) { if (n.kind === 'class' && /%\{\w+/.test(n.text)) odd = true; if (n.kind === 'group') walk(n); }); });
    })(tree);
    return odd ? 'class' : null;
  }

  function candidates(ctx, src, lines, hits) {
    var out = [], seen = {}, tree, open = oddNames(ctx, src);
    if (!open.length) open = unclosed(src);
    if (open.length) return open;
    if (P().tokens(src).some(function (t) { return R.grok.lookup(ctx, t.name) === null; })) return unknownNames(ctx, src);
    try { tree = P().parse(src); } catch (e) { return doubled(src, lines).concat(unbalanced(src)); }
    out = doubled(src, lines).concat(escapes(src, tree, lines));
    if (tree.alts.length > 1) return out;
    var steps = P().steps(src), breaks = 0;
    for (var i = 0; i < lines.length && breaks < BREAKS; i++) {
      if (hits && hits[i]) continue;
      var d;
      try { d = R.diagnose.diagnose(ctx, src, lines[i], steps); } catch (e) { return out; }
      if (!d || seen[d.fail + ':' + d.blame]) continue;
      seen[d.fail + ':' + d.blame] = 1;
      breaks++;
      out = out.concat(swaps(ctx, src, d, lines[i]), spacing(src, d), optionals(src, d, lines[i]), extras(ctx, src, d, lines), orders(src, d), literals(src, d, lines[i]));
    }
    return out;
  }

  // How far a partial repair gets on the lines it still misses: 0 to 1.
  function progress(ctx, pattern, lines, hits) {
    var i = hits ? hits.indexOf(null) : 0;
    if (!hits) return 0;
    if (i < 0) return 1;
    try {
      var d = R.diagnose.diagnose(ctx, pattern, lines[i]);
      return d ? (d.fail + (d.matchEnd / (lines[i].length + 1))) / (d.steps.length + 1) : 1;
    } catch (e) { return 0; }
  }

  function filled(hits) {
    var f = {};
    hits.forEach(function (h) { if (h) h.captures.forEach(function (c) { if (c.raw !== '') f[c.field] = 1; }); });
    return Object.keys(f).length;
  }

  // A value that starts with a separator means the pattern cut in the wrong place.
  function untidy(hits) {
    return hits.some(function (h) { return h && h.captures.some(function (c) { return /^[\s:;,|)\]]/.test(c.raw); }); });
  }

  /*
   * suggest(ctx, pattern, lines, { ms }) returns
   *   { total, before, broken, fixes: [{ pattern, after, edits: [why], kinds, cost }], weak }
   * fixes is best first and empty when nothing good was found. `weak` says that
   * only a catch-all or a long shot worked, so the page can say so.
   */
  function suggest(ctx, pattern, lines, opts) {
    var deadline = Date.now() + ((opts && opts.ms) || 4000);
    var hits = run(ctx, pattern, lines), before = count(hits), total = lines.length;
    var odd = suspicious(pattern, lines);
    var result = { total: total, before: odd ? 0 : before, broken: before < total || !!odd, fixes: [], weak: false, timedOut: false };
    var sample = lines.length > 200 ? pickSample(lines, hits, 200) : lines;

    if (!result.broken) {
      var t = oddNames(ctx, pattern)[0] || types(ctx, pattern, sample);
      if (t) { result.broken = true; result.fixes = [{ pattern: t.pattern, after: before, edits: [t.why], kinds: ['type'], cost: t.cost }]; }
      return result;
    }

    var beam = [{ pattern: pattern, edits: [], kinds: [], cost: 0, hits: run(ctx, pattern, sample) }];
    var tried = {}, found = [], base = odd ? 0 : count(beam[0].hits);
    tried[pattern] = 1;

    for (var level = 1; level <= MAX_EDITS && !result.timedOut; level++) {
      var next = [];
      for (var b = 0; b < beam.length && !result.timedOut; b++) {
        var state = beam[b];
        var list = candidates(ctx, state.pattern, sample, odd && level === 1 ? null : state.hits)
          .sort(function (x, y) { return x.cost - y.cost; });
        for (var i = 0; i < list.length; i++) {
          if (Date.now() > deadline) { result.timedOut = true; break; }
          var c = list[i];
          if (tried[c.pattern]) continue;
          tried[c.pattern] = 1;
          var h = run(ctx, c.pattern, sample);
          if (!h && !brokenSyntax(ctx, c.pattern)) continue;
          next.push({
            pattern: c.pattern, edits: state.edits.concat(c.why), kinds: state.kinds.concat(c.kind),
            cost: state.cost + c.cost, worst: Math.max(state.worst || 0, c.cost),
            hits: h, matched: h && !suspicious(c.pattern, sample) ? count(h) : 0
          });
        }
      }
      found = found.concat(next.filter(function (s) { return s.matched > base; }));
      if (found.some(function (s) { return s.matched === sample.length && s.worst < WEAK; })) break;
      next = next.filter(function (s) { return s.worst < WEAK; });
      next.sort(function (x, y) { return y.matched - x.matched || x.cost - y.cost; });
      next = next.slice(0, 60);
      next.forEach(function (s) { s.progress = Date.now() > deadline ? 0 : progress(ctx, s.pattern, sample, s.hits); });
      next.sort(function (x, y) { return y.matched - x.matched || y.progress - x.progress || x.cost - y.cost; });
      beam = next.slice(0, BEAM);
      if (!beam.length) break;
    }

    // A change that leaves a field empty on every line lost something.
    var most = found.reduce(function (n, s) { s.filled = filled(s.hits); return Math.max(n, s.filled); }, 0);
    found.forEach(function (s) { s.rank = s.cost + 25 * (most - s.filled) + (untidy(s.hits) ? 8 : 0); });
    found.sort(function (x, y) {
      return y.matched - x.matched || x.edits.length - y.edits.length || x.rank - y.rank || x.pattern.length - y.pattern.length;
    });
    // A repair that no longer reads most of the fields only looks like a match.
    var wanted = Object.keys(R.edit.fields(pattern).reduce(function (o, f) { o[f.field] = 1; return o; }, {})).length;
    var good = found.filter(function (s) { return s.worst < WEAK && s.cost < WEAK_TOTAL && s.filled >= Math.min(wanted, 2) && s.filled > wanted / 2; });
    result.weak = !good.length && found.length > 0;
    result.fixes = good.slice(0, 6).map(function (s) {
      var after = sample === lines ? s.matched : count(run(ctx, s.pattern, lines));
      return { pattern: s.pattern, after: after, edits: s.edits, kinds: s.kinds, cost: s.rank };
    }).filter(function (f) { return f.after > result.before; });
    return result;
  }

  function brokenSyntax(ctx, pattern) {
    if (P().tokens(pattern).some(function (t) { return R.grok.lookup(ctx, t.name) === null; })) return true;
    try { P().parse(pattern); return false; } catch (e) { return true; }
  }

  // Failing lines first: they are what the search needs to see.
  function pickSample(lines, hits, max) {
    var miss = [], ok = [];
    lines.forEach(function (l, i) { (hits && hits[i] ? ok : miss).push(l); });
    var m = miss.slice(0, Math.max(max - ok.length, Math.floor(max * 0.7)));
    return m.concat(ok.slice(0, max - m.length));
  }

  R.fix = { suggest: suggest };
})(globalThis.Regrok = globalThis.Regrok || {});
