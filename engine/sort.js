/*
 * sort.js: tells patterns from log lines in one paste.
 *
 * Also takes a pattern out of the config around it: a Logstash filter
 * (match => { "message" => "..." }) or an Elasticsearch "patterns": ["..."].
 */
(function (R) {
  'use strict';

  var TOKEN = /%\{[A-Za-z0-9_]+(?::[^{}]*)?\}/;
  var GROUP = /\(\?<[^=!>][^>]*>/;

  function clip(s) { return s.replace(/\\"/g, '"'); }

  // Pulls patterns out of a pasted config. Returns null when it isn't one.
  function fromConfig(text) {
    var found = [], custom = [], m;
    if (/"patterns"\s*:\s*\[/.test(text)) {
      m = /"patterns"\s*:\s*(\[(?:\s*"(?:[^"\\]|\\.)*"\s*,?)*\s*\])/.exec(text);
      try { found = JSON.parse(m[1]); } catch (e) { return null; }
      m = /"pattern_definitions"\s*:\s*(\{(?:\s*"(?:[^"\\]|\\.)*"\s*:\s*"(?:[^"\\]|\\.)*"\s*,?)*\s*\})/.exec(text);
      if (m) try { var defs = JSON.parse(m[1]); custom = Object.keys(defs).map(function (k) { return k + ' ' + defs[k]; }); } catch (e) { /* only the patterns, then */ }
      return found.length ? { patterns: found, custom: custom } : null;
    }
    if (!/match\s*=>/.test(text)) return null;
    var body = text.slice(text.search(/match\s*=>/)), q = '("(?:[^"\\\\]|\\\\.)*"|\'(?:[^\'\\\\]|\\\\.)*\')';
    m = new RegExp('^match\\s*=>\\s*[{\\[]\\s*' + q + '\\s*(?:=>|,)\\s*(\\[[\\s\\S]*?\\]\\s*[}\\]]|' + q + ')').exec(body);
    if (!m) return null;
    var strings = m[2].match(new RegExp(q, 'g')) || [];
    found = strings.map(function (s) { return clip(s.slice(1, -1)); });
    var d = /pattern_definitions\s*=>\s*\{([\s\S]*?)\n?\s*\}\s*(?:\n|$)/.exec(text);
    if (d) d[1].replace(new RegExp(q + '\\s*=>\\s*' + q, 'g'), function (all, k, v) { custom.push(k.slice(1, -1) + ' ' + clip(v.slice(1, -1))); });
    return found.length ? { patterns: found, custom: custom } : null;
  }

  // 'pattern', 'maybe' or 'log' for one line on its own.
  function judge(line) {
    var t = line.trim();
    if (TOKEN.test(t)) return 'pattern';
    if (GROUP.test(t)) return 'pattern';
    if (/%\{/.test(t)) return 'maybe';
    // Several regex signs that log lines rarely have.
    var signs = (t.match(/\\[dwsSDWb[\](){}.|]|\[\^|\(\?:|\.\*|[)\]][+*?]|^\^|[^\\]\$$/g) || []).length;
    return signs >= 3 ? 'maybe' : 'log';
  }

  /*
   * sort(text, as) returns { patterns, custom, logs, sure }.
   * as: undefined to decide here, 'logs' or 'pattern' when the person said which.
   * logs is text, so line handling stays in one place (lines.js).
   */
  function sort(text, as) {
    text = String(text || '').replace(/^\uFEFF/, '');
    if (as === 'logs') return { patterns: [], custom: '', logs: text, sure: true };
    var lines = text.split(/\r\n|\r|\n/);
    if (as === 'pattern') return { patterns: lines.map(function (l) { return l.trim(); }).filter(Boolean), custom: '', logs: '', sure: true };

    var config = /=>|"patterns"/.test(text) ? fromConfig(text) : null;
    if (config) {
      // Log lines may be pasted under or over the config.
      var rest = lines.filter(function (l) { return !/=>|^\s*[{}\[\]"'#]|^\s*(?:filter|grok|if|else)\b.*\{?\s*$|"(?:patterns|field|processors|description|grok|pattern_definitions)"/.test(l); });
      return { patterns: config.patterns, custom: config.custom.join('\n'), logs: rest.join('\n'), sure: true };
    }

    var patterns = [], custom = [], logs = [], sure = true, names = {};
    lines.forEach(function (l) { l.replace(/%\{([A-Za-z0-9_]+)/g, function (all, n) { names[n] = 1; }); });
    lines.forEach(function (l) {
      if (!l.trim()) { logs.push(l); return; }
      // "ORDERID ORD-[0-9]+" next to a pattern that uses ORDERID
      var def = /^\s*([A-Za-z0-9_]+)\s+\S/.exec(l);
      if (def && names[def[1]] && !new RegExp('%\\{' + def[1] + '\\b').test(l)) { custom.push(l.trim()); return; }
      var j = judge(l);
      if (j === 'log') { logs.push(l); return; }
      if (j === 'maybe') sure = false;
      patterns.push(l.trim());
    });
    // Many "patterns" in a row are more likely log lines about patterns.
    if (patterns.length > 10) sure = false;
    return { patterns: patterns, custom: custom.join('\n'), logs: logs.join('\n'), sure: sure };
  }

  R.sort = { sort: sort };
})(globalThis.Regrok = globalThis.Regrok || {});
