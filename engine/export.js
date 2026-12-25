/*
 * export.js: writes the result as config for Logstash or Elasticsearch, as
 * test cases, and as Dissect when the format is simple enough.
 *
 * job: { patterns: [text], set, custom (text), ecs (bool) }
 */
(function (R) {
  'use strict';

  // Plain names to Elastic Common Schema. Names not listed stay as they are.
  // https://www.elastic.co/docs/reference/ecs/ecs-field-reference
  var ECS = {
    client_ip: 'source.ip', port: 'source.port', src: 'source.ip', src_ip: 'source.ip', dst: 'destination.ip', dst_ip: 'destination.ip',
    host: 'host.name', level: 'log.level', logger: 'log.logger', file: 'log.origin.file.name', line: 'log.origin.file.line',
    method: 'http.request.method', path: 'url.original', url: 'url.full', status: 'http.response.status_code', bytes: 'http.response.body.bytes',
    referrer: 'http.request.referrer', http_version: 'http.version', request_id: 'http.request.id', user_agent: 'user_agent.original',
    user: 'user.name', email: 'user.email', pid: 'process.pid', program: 'process.name', thread: 'process.thread.name',
    protocol: 'network.transport'
  };

  function toEcs(pattern, target, taken) {
    return R.edit.fields(pattern).reduce(function (p, f) {
      var to = Object.prototype.hasOwnProperty.call(ECS, f.field) && ECS[f.field];
      if (!to || (taken[to] && taken[to] !== f.field)) return p;
      // status is only an HTTP code when it is a number
      if (f.field === 'status' && f.type !== 'int' && f.type !== 'long') return p;
      taken[to] = f.field;
      return R.edit.rename(p, f.field, target === 'logstash' ? '[' + to.split('.').join('][') + ']' : to);
    }, pattern);
  }

  // Elasticsearch rejects the whole line when an :int is over 2147483647, and
  // rounds a :float to about 7 digits. Logstash has neither limit.
  var WIDE = { int: 'long', float: 'double' };
  function widen(pattern) {
    return pattern.replace(R.parse.tokenRe('g'), function (all, name, field, type) {
      return WIDE[type] ? R.parse.tokenText(name, field, WIDE[type]) : all;
    });
  }

  function prepared(job, target) {
    return job.patterns.map(function (p) {
      if (target === 'elasticsearch') p = widen(p);
      return job.ecs ? toEcs(p, target, {}) : p;
    });
  }

  // How each field of the first pattern is called in the export.
  function exportNames(job, target) {
    var to = R.edit.fields(prepared(job, target)[0]), out = {};
    R.edit.fields(job.patterns[0]).forEach(function (f, i) { out[f.field] = to[i].field; });
    return out;
  }

  // Your own patterns that are used, directly or through each other.
  function customUsed(job) {
    var all = R.grok.parseCustom(job.custom), used = {};
    (function walk(text) {
      R.parse.tokens(text).forEach(function (t) {
        if (Object.prototype.hasOwnProperty.call(all, t.name) && !used[t.name]) { used[t.name] = all[t.name]; walk(all[t.name]); }
      });
    })(job.patterns.join(' '));
    return used;
  }

  // Does the choice of set change anything here? Logstash and Elasticsearch have
  // different defaults, so it has to be written down when it does. A pattern can
  // be the same in both sets and still use one that differs.
  function setMatters(job, sets) {
    var own = R.grok.parseCustom(job.custom), seen = {};
    function differs(text) {
      return R.parse.tokens(text).some(function (t) {
        if (seen[t.name]) return false;
        seen[t.name] = true;
        if (Object.prototype.hasOwnProperty.call(own, t.name)) return differs(own[t.name]);
        var a = sets['ecs-v1'][t.name], b = sets.legacy[t.name];
        return !a || !b || a.p !== b.p || differs(a.p);
      });
    }
    return job.patterns.some(differs);
  }

  // Logstash keeps backslashes as they are; only the quote needs care.
  function quote(s) {
    // A backslash right before the closing quote would keep the text open.
    if (/\\$/.test(s)) s += '(?:)';
    if (s.indexOf('"') < 0) return '"' + s + '"';
    if (s.indexOf("'") < 0) return "'" + s + "'";
    return '"' + s.replace(/"/g, '\\"') + '"';
  }

  // Fields that Logstash inputs often set before the filter runs. Grok leaves
  // out a captured value when the field is already there as an object, and
  // makes a list of both when it is text, unless it may overwrite it.
  var TAKEN = ['message', 'host', '[host][name]', 'path', 'type', 'event'];
  function overwritten(patterns) {
    return TAKEN.filter(function (name) {
      return patterns.some(function (p) { return R.edit.fields(p).some(function (f) { return f.field === name; }); });
    });
  }

  function logstash(job, sets) {
    var patterns = prepared(job, 'logstash'), custom = customUsed(job), names = Object.keys(custom), out = ['filter {', '  grok {'];
    if (patterns.length === 1) out.push('    match => { "message" => ' + quote(patterns[0]) + ' }');
    else {
      out.push('    match => {', '      "message" => [');
      patterns.forEach(function (p, i) { out.push('        ' + quote(p) + (i < patterns.length - 1 ? ',' : '')); });
      out.push('      ]', '    }');
    }
    if (names.length) {
      out.push('    pattern_definitions => {');
      names.forEach(function (n) { out.push('      "' + n + '" => ' + quote(custom[n])); });
      out.push('    }');
    }
    var over = overwritten(patterns);
    if (over.length) out.push('    overwrite => [' + over.map(quote).join(', ') + ']');
    if (setMatters(job, sets)) out.push('    ecs_compatibility => ' + (job.set === 'legacy' ? 'disabled' : 'v1'));
    return out.concat('  }', '}', '').join('\n');
  }

  function elasticsearch(job, sets) {
    var custom = customUsed(job), grok = { field: 'message', patterns: prepared(job, 'elasticsearch') };
    if (Object.keys(custom).length) grok.pattern_definitions = custom;
    if (setMatters(job, sets)) grok.ecs_compatibility = job.set === 'legacy' ? 'disabled' : 'v1';
    return JSON.stringify({ description: 'Made with regrok', processors: [{ grok: grok }] }, null, 2) + '\n';
  }

  // results: [{ text, fields: {name: value} | null }]
  function testCases(job, results) {
    return JSON.stringify({
      patterns: job.patterns,
      cases: results.filter(function (r) { return r.fields; }).map(function (r) { return { line: r.text, fields: r.fields }; }),
      not_matched: results.filter(function (r) { return !r.fields; }).map(function (r) { return r.text; })
    }, null, 2) + '\n';
  }

  function failed(results) {
    return results.filter(function (r) { return !r.fields; }).map(function (r) { return r.text; }).join('\n') + '\n';
  }

  // (?<timestamp>%{DATE} %{TIME}) is one field to Dissect, whatever is inside.
  function wholeGroups(pattern) {
    var tree = R.parse.parse(pattern);
    if (tree.alts.length > 1) return pattern;
    return tree.alts[0].filter(function (n) { return n.kind === 'group' && !n.q; }).reverse().reduce(function (p, n) {
      var m = /^\(\?<([^=!>][^>]*)>$/.exec(n.open);
      return m ? p.slice(0, n.start) + R.parse.tokenText('DATA', m[1]) + p.slice(n.end) : p;
    }, pattern);
  }

  /*
   * A Dissect version of one pattern, or null. Dissect only knows fixed
   * separators, so this writes one, runs it on every line and gives up unless
   * it reads exactly what the grok pattern reads.
   * hits: grok results for the lines, none of them null.
   */
  function dissect(pattern, lines, hits) {
    var steps, names = R.edit.fields(pattern).map(function (f) { return f.field; });
    try { steps = R.parse.steps(wholeGroups(pattern)); } catch (e) { return null; }
    var out = '', keys = [], last = null;
    if (steps[0] && steps[0].text === '^') steps = steps.slice(1);
    if (steps.length && /^(?:\$|\\s\*\$)$/.test(steps[steps.length - 1].text)) steps = steps.slice(0, -1);
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i], next = steps[i + 1];
      if (s.kind === 'lit') { out += s.value; last = null; continue; }
      if (s.text === '\\s+' && last) { out = out.slice(0, -1) + '->} '; last = null; continue; }
      if (s.kind !== 'tok' || s.q || last) return null;
      var words = 1;
      if (s.field && next && /^(?: |\\s\+)/.test(next.text)) {
        var counts = hits.map(function (h) {
          var c = h.captures.filter(function (x) { return x.field === s.field; })[0];
          return c ? c.raw.split(' ').length : 1;
        });
        words = counts[0];
        if (counts.some(function (n) { return n !== words; })) return null;
      }
      if (/[^\w]/.test(s.field || '')) return null;
      out += '%{' + (s.field || '') + '}';
      for (var w = 1; w < words; w++) out += ' %{+' + s.field + '}';
      if (s.field) keys.push({ field: s.field, type: s.type });
      last = s;
    }
    if (!keys.length || names.some(function (n) { return !keys.some(function (k) { return k.field === n; }); })) return null;
    // Logstash's config can't hold these texts: it has no escapes.
    if (/\\$/.test(out) || (/"/.test(out) && /'/.test(out))) return null;
    try {
      var compiled = R.dissect.compile(out);
      var same = lines.every(function (line, n) {
        var r = R.dissect.match(compiled, line);
        return r.matched && keys.every(function (k) {
          var c = hits[n].captures.filter(function (x) { return x.field === k.field; })[0];
          return c && r.event[k.field] === c.raw;
        });
      });
      if (!same) return null;
    } catch (e) { return null; }
    return { pattern: out, keys: keys };
  }

  function dissectConfig(d, target, job) {
    var names = exportNames(job, target), typed = d.keys.filter(function (k) { return k.type; });
    var pattern = d.pattern.replace(/%\{(\+?)(\w+)/g, function (all, plus, name) { return '%{' + plus + names[name]; });
    if (target === 'elasticsearch') {
      var steps = [{ dissect: { field: 'message', pattern: pattern, append_separator: ' ' } }];
      typed.forEach(function (k) { steps.push({ convert: { field: names[k.field], type: WIDE[k.type] || k.type } }); });
      return JSON.stringify({ description: 'Made with regrok', processors: steps }, null, 2) + '\n';
    }
    var out = ['filter {', '  dissect {', '    mapping => { "message" => ' + quote(pattern) + ' }'];
    if (typed.length) out.push('    convert_datatype => { ' + typed.map(function (k) { return '"' + names[k.field] + '" => "' + k.type + '"'; }).join(' ') + ' }');
    return out.concat('  }', '}', '').join('\n');
  }

  R.exporter = {
    ECS: ECS, logstash: logstash, elasticsearch: elasticsearch, testCases: testCases, failed: failed,
    dissect: dissect, dissectConfig: dissectConfig
  };
})(globalThis.Regrok = globalThis.Regrok || {});
