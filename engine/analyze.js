/*
 * analyze.js: the few calls the page makes. Each takes a context (grok.js)
 * and plain data, and returns plain data that can cross to another thread.
 */
(function (R) {
  'use strict';

  // The first pattern that matches a line wins, as in Logstash and Elasticsearch.
  function results(ctx, patterns, lines) {
    var compiled = patterns.map(function (p) { return R.grok.compile(ctx, p); });
    return lines.map(function (line) {
      for (var i = 0; i < compiled.length; i++) {
        var m = R.grok.matchLine(ctx, compiled[i], line);
        if (m) return { p: i, start: m.start, end: m.end, captures: m.captures };
      }
      return null;
    });
  }

  // Put a pattern that also takes other patterns' lines after them.
  function order(ctx, groups, lines) {
    if (groups.length < 2 || groups.length > 40) return groups;
    var steals = groups.map(function (g) {
      var c = R.grok.compile(ctx, g.pattern);
      return groups.filter(function (o) { return o !== g && R.grok.matchLine(ctx, c, lines[o.lines[0]]); }).length;
    });
    return groups.map(function (g, i) { return { g: g, s: steals[i], i: i }; })
      .sort(function (a, b) { return a.s - b.s || a.i - b.i; }).map(function (x) { return x.g; });
  }

  // Which pattern gets furthest into a line it doesn't match, and where it stops.
  function stop(ctx, patterns, line) {
    var best = null;
    patterns.forEach(function (p, i) {
      try {
        var d = R.diagnose.diagnose(ctx, p, line);
        if (!d) return;
        var far = d.fail / d.steps.length;
        if (best && far <= best.far) return;
        best = Object.assign({ far: far, p: i, from: d.from, matchStart: d.matchStart }, R.diagnose.describe(d, line));
      } catch (e) { /* no answer for this pattern */ }
    });
    return best;
  }

  var MAX_STOPS = 100; // unmatched lines that get an explanation

  // Run patterns on lines: used after every edit.
  function match(ctx, patterns, lines) {
    var res = results(ctx, patterns, lines), stops = {}, n = 0;
    res.forEach(function (r, i) { if (!r && n++ < MAX_STOPS && patterns.length) stops[i] = stop(ctx, patterns, lines[i]); });
    return {
      patterns: patterns, results: res, stops: stops,
      matched: res.filter(Boolean).length, total: lines.length,
      warnings: patterns.map(function (p) { return R.grok.checkTypes(ctx, p).map(function (w) { return w.message; }); })
    };
  }

  function detect(ctx, lines) {
    var d = R.detect.detect(ctx, lines), groups = order(ctx, d.groups, lines);
    var out = match(ctx, groups.map(function (g) { return g.pattern; }), lines);
    out.guesses = groups.map(function (g) { return g.guesses; });
    out.json = d.json;
    return out;
  }

  // Repair the pattern that is closest to the lines nothing matches.
  function fix(ctx, patterns, lines, which) {
    var res = null, at = which || 0;
    try { res = results(ctx, patterns, lines); } catch (e) { /* a pattern that doesn't compile is what we are here for */ }
    var mine = lines;
    if (res && patterns.length > 1) {
      var miss = res.indexOf(null);
      if (which === undefined && miss >= 0) { var s = stop(ctx, patterns, lines[miss]); at = s ? s.p : 0; }
      mine = lines.filter(function (l, i) { return !res[i] || res[i].p === at; });
    }
    var out = R.fix.suggest(ctx, patterns[at], mine);
    out.p = at;
    var first = mine.filter(function (l) { try { return !R.grok.match(ctx, patterns[at], [l])[0]; } catch (e) { return true; } })[0];
    if (first !== undefined) {
      out.line = first;
      try { out.stop = stop(ctx, [patterns[at]], first); } catch (e) { out.stop = null; }
    }
    return out;
  }

  function explain(ctx, patterns) {
    return patterns.map(function (p) {
      try { return { pattern: p, pieces: R.explain.explain(ctx, p) }; } catch (e) { return { pattern: p, error: e.message }; }
    });
  }

  function exports(ctx, job, lines, sets) {
    var out = { logstash: R.exporter.logstash(job, sets), elasticsearch: R.exporter.elasticsearch(job, sets) };
    var res = results(ctx, job.patterns, lines);
    var rows = res.map(function (r, i) {
      if (!r) return { text: lines[i], fields: null };
      var f = {};
      r.captures.forEach(function (c) { f[c.field] = c.value; });
      return { text: lines[i], fields: f };
    });
    out.tests = R.exporter.testCases(job, rows);
    out.failed = rows.some(function (r) { return !r.fields; }) ? R.exporter.failed(rows) : null;
    var d = job.patterns.length === 1 && lines.length && res.every(Boolean) ? R.exporter.dissect(job.patterns[0], lines, res) : null;
    out.dissect = d ? { logstash: R.exporter.dissectConfig(d, 'logstash', job), elasticsearch: R.exporter.dissectConfig(d, 'elasticsearch', job) } : null;
    return out;
  }

  /*
   * read(ctx options, text, as): everything for a fresh paste.
   * kind: 'logs' | 'both' | 'pattern' | 'empty'
   */
  function read(open, opts, text, as) {
    var s = R.sort.sort(text, as), l = R.lines.split(s.logs);
    // Reading the same paste twice must not add its definitions twice.
    var have = (opts.custom || '').split('\n');
    var custom = have.concat((s.custom || '').split('\n').filter(function (c) { return have.indexOf(c) < 0; })).filter(Boolean).join('\n');
    var ctx = open(Object.assign({}, opts, { custom: custom }));
    var lines = l.lines.map(function (x) { return x.text; });
    var out = { sure: s.sure, custom: custom, lines: l.lines, dropped: l.dropped };
    out.kind = s.patterns.length ? (lines.length ? 'both' : 'pattern') : (lines.length ? 'logs' : 'empty');
    if (out.kind === 'logs') out.match = detect(ctx, lines);
    if (out.kind === 'pattern') out.explain = explain(ctx, s.patterns);
    if (out.kind === 'both') {
      try { out.match = match(ctx, s.patterns, lines); } catch (e) {
        if (!e.isGrokError) throw e;
        out.error = e.message;
        out.match = { patterns: s.patterns, results: lines.map(function () { return null; }), stops: {}, matched: 0, total: lines.length, warnings: [] };
      }
      out.fix = fix(ctx, s.patterns, lines);
    }
    R.grok.dispose(ctx);
    return out;
  }

  R.analyze = { read: read, match: match, fix: fix, explain: explain, exports: exports, detect: detect };
})(globalThis.Regrok = globalThis.Regrok || {});
