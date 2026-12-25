/*
 * detect.js: finds the fields in raw log lines and writes patterns for them.
 *
 * Lines are cut into chunks (chunks.js). Lines whose chunks line up become one
 * group and each column of a group becomes a field (fields.js). Where columns
 * stop lining up, free text has started and the rest is `message`. Every
 * pattern is run on its lines before it is returned.
 */
(function (R) {
  'use strict';

  var C = R.chunks, F = R.fields;
  var SAMPLE = 400; // lines looked at when working out a format
  function esc(s) { return R.parse.escapeText(s); }

  var sepOf = C.gap, LABEL = C.LABEL, NAMELESS = C.NAMELESS;

  // ---- one separator all the way through -----------------------------------

  var SEPARATORS = [
    { text: '|', min: 2 }, { text: '\t', min: 2 }, { text: ' - ', min: 2 }, { text: ';', min: 2 }, { text: ',', min: 3 }
  ];

  function separated(rows) {
    for (var i = 0; i < SEPARATORS.length; i++) {
      var s = SEPARATORS[i];
      var n = rows.map(function (r) { return r.line.split(s.text).length - 1; });
      var low = Math.min.apply(null, n), high = Math.max.apply(null, n);
      if (low < s.min) continue;
      // Only the last cell, the free text, may contain the separator itself.
      var cells = rows.map(function (r) {
        var p = r.line.split(s.text);
        return p.slice(0, low).concat(p.slice(low).join(s.text));
      });
      var clear = cells.every(function (c) {
        return c.slice(0, -1).every(function (x) { x = x.trim(); return x.length < 80 && (!/\s\S+\s\S+\s/.test(x) || C.wholeDate(x)); });
      });
      if (!clear) continue;
      if (s.text === ',' && (high !== low || cells.some(function (c) { return c[1].indexOf('=') >= 0; }))) continue;
      return [{ rows: rows, pattern: '^' + delimited(cells, s.text, F.namer()) }];
    }
    return null;
  }

  function delimited(cells, sep, names) {
    var out = '', n = cells[0].length;
    var pad = /\S/.test(sep) && sep.length === 1 && cells.some(function (c) { return c.some(function (x) { return x !== x.trim(); }); });
    for (var i = 0; i < n; i++) {
      var values = cells.map(function (c) { return c[i].trim(); }), real = values.filter(Boolean);
      if (i) out += pad ? '\\s*' + esc(sep) + '\\s*' : esc(sep);
      else if (pad) out += '\\s*';
      var spaced = real.some(function (v) { return /\s/.test(v) && !C.wholeDate(v); });
      if (i === n - 1 && spaced && !real.every(function (v) { return /^"[^"]*"$/.test(v); })) return out + '%{GREEDYDATA:' + names.take('message') + '}';
      var piece = cell(real, names, spaced);
      out += real.length && real.length < values.length ? '(?:' + piece + ')?' : piece;
    }
    return out + (pad ? '\\s*$' : '$');
  }

  function cell(values, names, spaced) {
    var all = function (re) { return values.length && values.every(function (v) { return re.test(v); }); };
    if (!values.length) return '%{DATA:' + names.take(null) + '}';
    if (all(/^"[^"]*"$/)) return '"%{DATA:' + names.take(null) + '}"';
    if (all(/^\[[^\]]*\]$/)) return '\\[%{DATA:' + names.take(null) + '}\\]';
    if (spaced) return R.template.all(values.map(C.chunks), names) || '%{DATA:' + names.take(null) + '}';
    var cs = values.map(function (v) { var c = C.chunks(v); return c.length === 1 ? c[0] : null; });
    var one = cs.every(function (c) { return c && C.family(c) === C.family(cs[0]); });
    var piece;
    if (one && cs[0].kind === 'kv') {
      var key = cs[0].key;
      piece = esc(key) + '=' + (cs[0].quoted ? '"%{DATA:' + names.take(F.clean(key)) + '}"' : F.field(cs.map(function (c) { return c.inner; }), { names: names, label: key }));
    } else if (one && cs[0].parts && !cs[0].end) piece = F.column(cs, names, {});
    else piece = F.field(values, { names: names });
    // These would run over a separator that isn't a space.
    return piece.replace(/%\{(?:NOTSPACE|URIPATHPARAM|URI):/g, '%{DATA:');
  }

  // ---- lining lines up -----------------------------------------------------

  function at(rows, c) { return rows.map(function (r) { return r.cs[c]; }); }
  function groupBy(rows, key) {
    var by = {}, order = [];
    rows.forEach(function (r) { var k = key(r); if (!by[k]) { by[k] = []; order.push(k); } by[k].push(r); });
    return order.map(function (k) { return by[k]; });
  }

  // Lines from different formats go to different groups before anything else.
  function align(rows) {
    var groups = [];
    groupBy(rows, function (r) { return C.family(r.cs[0]); }).forEach(function (part) { build(part, 0, []); });
    return groups;

    function build(rows, c, cols) {
      for (;; c++) {
        var cs = at(rows, c);
        if (!cs.some(Boolean)) return done(rows, cols, null);
        if (!cs.every(Boolean)) return tail(rows, c, cols);
        if (cs.every(function (x) { return x.kind === 'kv'; })) return pairs(rows, c, cols);
        var parts = groupBy(rows, function (r) { return C.family(r.cs[c]); });
        if (parts.length > 1) {
          // A piece only some lines have, such as [thread]: a pattern each.
          if (!cs.every(C.structural)) return tail(rows, c, cols);
          return parts.forEach(function (p) { build(p, c, cols.slice()); });
        }
        if (!isColumn(rows, c)) return tail(rows, c, cols);
        cols.push(c);
        if (cs[0].kind === 'prog' || cs[0].kind === 'level:') {
          // "name:" is where a message starts, unless an id or key=value follows.
          var next = at(rows, c + 1);
          var ids = rows.filter(function (r) { return r.cs[c + 1] && r.cs[c + 1].kind === 'id:'; });
          if (ids.length === rows.length) { cols.push(++c); next = at(rows, c + 1); } else if (ids.length) {
            done(ids, cols.concat(c + 1), c + 2);
            rows = rows.filter(function (r) { return ids.indexOf(r) < 0; });
          }
          if (!next.every(function (x) { return x && x.kind === 'kv'; })) return done(rows, cols, c + 1);
        }
      }
    }

    // Is this column a field, or the first word of a message?
    function isColumn(rows, c) {
      var cs = at(rows, c), next = at(rows, c + 1);
      if (cs.every(C.strong) || cs.every(function (x) { return !C.prose(x); })) return true;
      // One capital letter, such as the F in "stdout F text", is a code.
      if (cs.every(function (x) { return /^[B-Z]$/.test(x.text); }) && next.every(Boolean)) return true;
      if (cs.every(function (x) { return /^std(?:out|err)$/.test(x.text); })) return true;
      if (next.every(function (n) { return n && C.strong(n) && C.family(n) !== 'plain'; })) return true;
      if (LABEL.test(cs[0].text) && cs.every(function (x) { return x.text === cs[0].text; }) && next.every(function (n) { return n && C.strong(n); })) return true;
      return c > 0 && clearShape(rows, c);
    }

    // The rest of every line is mostly clear pieces, in the same shape.
    function clearShape(rows, c) {
      return groupBy(rows, function (r) { return shape(r, c); }).length === 1 && rows.every(function (r) {
        var rest = r.cs.slice(c), s = rest.filter(C.strong).length;
        return s >= 2 && s / rest.length >= 0.6;
      });
    }
    function shape(r, c) { return r.cs.slice(c).map(C.family).join(' '); }

    // From here the lines stop agreeing. Lines that still share a clear shape,
    // such as "request GET /a 200 2ms", get a pattern of their own.
    function tail(rows, c, cols) {
      if (free(rows, c, F.namer())) return done(rows, cols, c);
      var parts = groupBy(rows, function (r) { return shape(r, c); }), rest = [];
      parts.forEach(function (p) {
        if (parts.length > 1 && p.length > 1 && p[0].cs.length - c >= 3 && clearShape(p, c)) build(p, c, cols.slice());
        else rest = rest.concat(p);
      });
      if (rest.length) done(rest, cols, c);
    }

    // key=value pairs. Lines may leave some keys out.
    function pairs(rows, c, cols) {
      rows.forEach(function (r) {
        r.keys = [];
        for (var i = c; r.cs[i] && r.cs[i].kind === 'kv'; i++) r.keys.push(r.cs[i].key);
      });
      var long = rows.reduce(function (a, r) { return r.keys.length > a.length ? r.keys : a; }, []);
      var fits = function (r) {
        var i = 0;
        long.forEach(function (k) { if (r.keys[i] === k) i++; });
        return i === r.keys.length;
      };
      var other = rows.filter(function (r) { return !fits(r); });
      done(rows.filter(fits), cols, null, { at: c, keys: long });
      if (other.length) pairs(other, c, cols);
    }

    function done(rows, cols, rest, kv) {
      groups.push({ rows: rows, pattern: write(rows, cols, rest, kv) });
    }
  }

  // What is known about the part from chunk c on: pattern text, or null.
  function free(rows, c, names) {
    if (!rows.every(function (r) { return r.cs[c]; })) return null;
    var text = rows.map(function (r) { return r.cs.slice(c).map(function (x, i) { return (i ? x.sep : '') + x.text; }).join(''); });
    for (var i = 0; i < 2; i++) {
      var cells = text.map(function (t) { return t.split('|;'[i]); }), n = cells[0].length;
      if (n > 2 && cells.every(function (x) { return x.length === n; })) return delimited(cells, '|;'[i], names);
    }
    return R.template.around(rows.map(function (r) { return r.cs.slice(c); }), names);
  }

  function accessLog(rows) {
    return rows.every(function (r) { return r.cs[3] && /^(?:ip|word)$/.test(r.cs[0].kind) && r.cs[3].open === '[' && C.date(r.cs[3].inner); });
  }

  // cols: columns that are fields. rest: where free text starts, or null.
  function write(rows, cols, rest, kv) {
    var names = F.namer(), out = '^', label = null, web = accessLog(rows);
    if (rows.some(function (r) { return r.cs[0].sep; })) out += '\\s*';
    cols.forEach(function (c, n) {
      var cs = at(rows, c), next = at(rows, c + 1), text = cs[0].text;
      var same = cs.every(function (x) { return x.text === text; });
      if (n) out += sepOf(cs);
      if (same && LABEL.test(text) && (cs[0].kind === 'prog' || next.every(function (x) { return x && C.strong(x) && !/^(?:mark|dash)/.test(x.kind); }))) {
        out += esc(text);
        label = text.replace(/\W+$/, '');
        return;
      }
      var where = { label: label && !NAMELESS.test(label) ? label : null };
      label = null;
      if (web && (c === 1 || c === 2)) { out += '%{NOTSPACE:' + names.take(c === 1 ? 'ident' : 'user') + '}'; return; }
      if (cs.every(function (x) { return x.kind === 'dash'; })) { out += '-'; return; }
      // A plain word between the date and the program is the host.
      var host = !where.label && !names.seen('host') && c > 0 && rows[0].cs[c - 1].date && cs.every(function (x) { return /^word$/.test(x.kind); }) &&
        next.every(function (x) { return x && /^(?:prog|kv|level|word)/.test(x.kind); });
      if (host && cs.every(function (x) { return R.pick.BY_NAME.HOSTNAME.re.test(x.core); })) { out += '%{HOSTNAME:' + names.take('host') + '}'; return; }
      out += F.column(cs, names, where);
    });
    if (kv) return out + keyValues(rows, kv, names, cols.length > 0);
    var has = rest === null ? [] : rows.filter(function (r) { return r.cs[rest]; });
    if (!has.length) return out + (rows.some(function (r) { return /\s$/.test(r.line); }) ? '\\s*$' : '$');
    var known = has.length === rows.length && free(rows, rest, names);
    if (known) return out + (cols.length ? sepOf(at(rows, rest)) : '') + known;
    var message = (cols.length ? sepOf(at(has, rest)) : '') + '%{GREEDYDATA:' + names.take('message') + '}';
    return out + (has.length === rows.length ? message : '(?:' + message + ')?');
  }

  function keyValues(rows, kv, names, lead) {
    var out = '', next = rows.map(function () { return kv.at; }), open = false;
    // What follows the last pair, when it is as clear as the pairs: "H=mx1 [10.0.0.1]"
    var trailing = rows.map(function (r) { return r.cs.slice(kv.at + r.keys.length); });
    if (rows.length < 3 || !R.template.all(trailing, F.namer())) trailing = null;
    kv.keys.forEach(function (key, n) {
      var cs = [], more = 0;
      rows.forEach(function (r, i) {
        var c = r.cs[next[i]];
        if (!c || c.kind !== 'kv' || c.key !== key) return;
        cs.push(c);
        next[i]++;
        if (r.cs[next[i]] && r.cs[next[i]].kind !== 'kv') more++; // text follows this value
      });
      var name = names.take(F.clean(key)), quotes = cs.filter(function (c) { return c.quoted; }).length, piece;
      if (more && !trailing && !quotes && n === kv.keys.length - 1) { piece = '%{GREEDYDATA:' + name + '}'; open = true; }
      else if (quotes === cs.length) piece = '"%{DATA:' + name + '}"';
      else if (quotes) piece = '(?:"%{DATA:' + name + '}"|%{NOTSPACE:' + name + '})';
      else if (cs.every(function (c) { return /^glued/.test(C.classify(c.inner).kind); })) piece = F.value(cs.map(function (c) { return c.inner; }), names, name);
      else piece = F.field(cs.map(function (c) { return c.inner; }), { names: F.namer(), label: name });
      var after = cs[0].after;
      if (!cs.every(function (c) { return c.after === after; })) after = null;
      if (after) piece = piece.replace('%{NOTSPACE:', '%{DATA:');
      var text = (n || lead ? sepOf(cs) : '') + esc(key) + '=' + piece + (after === null ? '[,;]?' : esc(after));
      out += cs.length === rows.length ? text : '(?:' + text + ')?';
    });
    if (open) return out;
    if (trailing) return out + C.gap(trailing.map(function (l) { return l[0]; })) + R.template.all(trailing, names) + '\\s*$';
    var extra = rows.some(function (r, i) { return r.cs[next[i]]; });
    return out + (extra ? '(?:\\s+%{GREEDYDATA:' + names.take('message') + '})?' : '\\s*$');
  }

  // ---- entry ---------------------------------------------------------------

  // A pattern must read the lines it was made from. Where one doesn't, the
  // piece that stopped it takes anything instead.
  function loosen(ctx, pattern, rows) {
    for (var n = 0; n < 6; n++) {
      var compiled = R.grok.compile(ctx, pattern), miss = rows.filter(function (r) { return !R.grok.matchLine(ctx, compiled, r.line); })[0];
      if (!miss) break;
      var d = R.diagnose.diagnose(ctx, pattern, miss.line), t = d && (d.token || d.steps.slice(0, d.blame).reverse().filter(function (s) { return s.kind === 'tok'; })[0]);
      if (!t || R.pick.catchAll(t.name)) break;
      var name = t.name === 'NOTSPACE' || /^[^\s\\]/.test(pattern.slice(t.bodyEnd)) ? 'DATA' : 'NOTSPACE';
      pattern = pattern.slice(0, t.start) + R.parse.tokenText(name, t.field, null) + pattern.slice(t.bodyEnd);
    }
    return pattern;
  }

  function isJson(line) {
    if (!/^\s*\{.*\}\s*$/.test(line)) return false;
    try { JSON.parse(line); return true; } catch (e) { return false; }
  }

  /*
   * detect(ctx, lines, { ms }) returns
   *   { groups: [{ pattern, lines: [index], guesses: [field] }], unmatched: [index], json }
   * Groups are largest first. `json` means the lines need a JSON parser, not grok.
   */
  function detect(ctx, lines, opts) {
    var deadline = Date.now() + ((opts && opts.ms) || 4000);
    var all = lines.map(function (l, i) { return i; });
    var json = lines.filter(isJson).length;
    if (json && json >= lines.length * 0.8) return { groups: [], unmatched: all, json: true };

    var left = lines.map(function (line, i) { return { i: i, line: line, cs: C.chunks(line) }; });
    var found = [], blank = left.filter(function (r) { return !r.cs.length; });
    left = left.filter(function (r) { return r.cs.length; });

    // Each round works out patterns from a sample of what is still unmatched.
    for (var round = 0; round < 6 && left.length && Date.now() < deadline; round++) {
      var before = left.length;
      var got = separated(left.slice(0, SAMPLE)) || align(left.slice(0, SAMPLE));
      got.sort(function (a, b) { return b.rows.length - a.rows.length; });
      var fresh = got.map(function (g) {
        try { g.pattern = loosen(ctx, g.pattern, g.rows); return { pattern: g.pattern, compiled: R.grok.compile(ctx, g.pattern), rows: g.rows, lines: [] }; } catch (e) { return null; }
      }).filter(Boolean);
      // A line goes to the pattern built from it, else to the first that fits.
      left = left.filter(function (r) {
        if (Date.now() > deadline) return true;
        var own = fresh.filter(function (g) { return g.rows.indexOf(r) >= 0; });
        var home = own.concat(fresh).filter(function (g) { return R.grok.matchLine(ctx, g.compiled, r.line); })[0];
        if (home) home.lines.push(r.i);
        return !home;
      });
      fresh.forEach(function (g) {
        var twin = found.filter(function (f) { return f.pattern === g.pattern; })[0];
        if (twin) twin.lines = twin.lines.concat(g.lines);
        else if (g.lines.length) found.push(g);
      });
      if (left.length === before) break;
    }

    found.sort(function (a, b) { return b.lines.length - a.lines.length; });
    return {
      groups: found.map(function (g) {
        return {
          pattern: g.pattern,
          lines: g.lines.sort(function (a, b) { return a - b; }),
          guesses: R.grok.compile(ctx, g.pattern).groups.map(function (x) { return x.field; }).filter(function (f) { return /^field_\d+$/.test(f); })
        };
      }),
      unmatched: left.concat(blank).map(function (r) { return r.i; }).sort(function (a, b) { return a - b; }),
      json: false
    };
  }

  R.detect = { detect: detect };
})(globalThis.Regrok = globalThis.Regrok || {});
