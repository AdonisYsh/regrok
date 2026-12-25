/*
 * grok.js: turns a grok pattern into one Oniguruma regex and reads captures.
 *
 * Grok is a macro language on top of regex. %{IP:client} expands to a named
 * group holding the regex called IP. Logstash and Elasticsearch both run the
 * result on an Oniguruma engine; this uses the same family through WebAssembly.
 */
(function (R) {
  'use strict';

  var MAX_EXPANSIONS = 1000;   // stops circular definitions
  var MAX_LENGTH = 400000;     // stops definitions that multiply
  var SCANNER_CACHE = 400;

  // What may follow the field name. Anything else is ignored without an error
  // by both products, which is why it deserves a warning.
  // Logstash: logstash-filter-grok docs. Elasticsearch: GrokCaptureType.java.
  var TYPES = {
    logstash: ['int', 'float'],
    elasticsearch: ['int', 'long', 'float', 'double', 'boolean']
  };
  var PRODUCT = { logstash: 'Logstash', elasticsearch: 'Elasticsearch' };

  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }

  function grokError(message, extra) {
    var e = new Error(message);
    e.isGrokError = true;
    return Object.assign(e, extra || {});
  }

  // "NAME regex" per line, # for comments: the format Logstash pattern files use.
  function parseCustom(text) {
    var out = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m = /^\s*([A-Za-z0-9_]+)\s+(.*\S)\s*$/.exec(line);
      if (m && !/^\s*#/.test(line)) out[m[1]] = m[2];
    });
    return out;
  }

  function lookup(ctx, name) {
    if (has(ctx.custom, name)) return ctx.custom[name];
    if (has(ctx.defs, name)) return ctx.defs[name].p;
    return null;
  }

  function expand(ctx, pattern) {
    var re = R.parse.tokenRe(), fields = {}, count = 0, n = 0, m;
    var regex = pattern;
    while ((m = re.exec(regex))) {
      if (++n > MAX_EXPANSIONS || regex.length > MAX_LENGTH) {
        throw grokError('This pattern never finishes expanding. A custom pattern probably refers to itself.');
      }
      var body = lookup(ctx, m[1]);
      if (body === null) throw grokError('There is no pattern called ' + m[1] + '.', { unknown: m[1] });
      var open = '(?:';
      var name = m[2] && /^[\w@.[\]-]*/.exec(m[2])[0];
      // Logstash reads a name up to the first odd character and drops the rest.
      // Elasticsearch takes the whole %{...} for plain text.
      if (name !== m[2] && ctx.target === 'elasticsearch') {
        throw grokError('Elasticsearch doesn\'t read ' + m[0] + ' as a field. A name can have letters, digits and _ - . @ [ ].');
      }
      if (name) {
        var g = 'rgk' + count++;
        fields[g] = { field: name, type: name === m[2] ? m[3] || null : null };
        open = '(?<' + g + '>';
      }
      regex = regex.slice(0, m.index) + open + body + ')' + regex.slice(m.index + m[0].length);
    }
    return { regex: renameInline(regex, fields, count), fields: fields };
  }

  // (?<first.name>..) and (?<[a][b]>..) are fine in Logstash, but this build of
  // the engine refuses some of those names. Give each a safe one to run with.
  function renameInline(regex, fields, count) {
    var safe = {}, out = '', from = 0;
    groups(regex).forEach(function (g) {
      if (fields[g.name]) return;
      if (!has(safe, g.name)) {
        safe[g.name] = 'rgk' + count++;
        fields[safe[g.name]] = { field: g.name, type: null };
      }
      out += regex.slice(from, g.at) + '(?<' + safe[g.name] + '>';
      from = g.at + g.length;
    });
    out += regex.slice(from);
    return out.replace(/(\\\\)|\\k<([^>]+)>/g, function (all, slash, name) {
      return !slash && has(safe, name) ? '\\k<' + safe[name] + '>' : all;
    });
  }

  // Named groups in order of their opening bracket: [{ index, name, at, length }].
  function groups(regex) {
    var out = [], index = 0;
    for (var i = 0; i < regex.length; i++) {
      var c = regex[i];
      if (c === '\\') { i++; continue; }
      if (c === '[') {
        var e = R.parse.classEnd(regex, i);
        if (e > 0) i = e - 1;
        continue;
      }
      if (c !== '(') continue;
      if (regex[i + 1] !== '?') { index++; continue; }
      // (?<name> or (?'name', but not the lookbehinds (?<= and (?<!
      var m = /^\(\?(?:<([^=!>][^>]*)>|'([^']+)')/.exec(regex.slice(i, i + 200));
      if (m) out.push({ index: ++index, name: m[1] || m[2], at: i, length: m[0].length });
    }
    return out;
  }

  /*
   * ctx = everything a match depends on besides the pattern and the lines.
   * opts: { onig, sets, set, custom (text), target }
   */
  function context(opts) {
    return {
      onig: opts.onig,
      defs: opts.sets[opts.set] || opts.sets['ecs-v1'],
      custom: parseCustom(opts.custom),
      target: TYPES[opts.target] ? opts.target : 'logstash',
      cache: new Map()
    };
  }

  function scanner(ctx, regex) {
    var hit = ctx.cache.get(regex);
    if (hit) { ctx.cache.delete(regex); ctx.cache.set(regex, hit); return hit; }
    var s;
    try {
      s = new ctx.onig.OnigScanner([regex]);
    } catch (e) {
      throw grokError('This is not a valid pattern: ' + e.message + '.');
    }
    ctx.cache.set(regex, s);
    if (ctx.cache.size > SCANNER_CACHE) {
      var oldest = ctx.cache.keys().next().value;
      ctx.cache.get(oldest).dispose(); // WASM memory is not garbage collected
      ctx.cache.delete(oldest);
    }
    return s;
  }

  function dispose(ctx) {
    ctx.cache.forEach(function (s) { s.dispose(); });
    ctx.cache.clear();
  }

  // Search one line from a position. Returns { start, end, caps } or null.
  function search(ctx, regex, line, from) {
    var s = scanner(ctx, regex);
    var str = new ctx.onig.OnigString(line);
    try {
      var m = s.findNextMatchSync(str, from || 0);
      return m && { start: m.captureIndices[0].start, end: m.captureIndices[0].end, caps: m.captureIndices };
    } finally {
      str.dispose();
    }
  }

  function compile(ctx, pattern) {
    var x = expand(ctx, pattern);
    try {
      scanner(ctx, x.regex); // reports a bad regex now, not on the first line
    } catch (e) {
      R.parse.parse(pattern); // says where the bracket is missing, if that is why
      throw e;
    }
    return {
      pattern: pattern,
      regex: x.regex,
      groups: groups(x.regex).map(function (g) {
        var f = x.fields[g.name];
        return { index: g.index, field: f ? f.field : g.name, type: f ? f.type : null };
      })
    };
  }

  function coerce(raw, type, target) {
    if (!type || TYPES[target].indexOf(type) < 0) return raw;
    if (type === 'boolean') return raw.toLowerCase() === 'true';
    var n = type === 'int' || type === 'long' ? parseInt(raw, 10) : parseFloat(raw);
    return isNaN(n) ? raw : n;
  }

  // null when the line does not match, else { start, end, captures: [...] }
  function matchLine(ctx, compiled, line) {
    var m = search(ctx, compiled.regex, line, 0);
    if (!m) return null;
    var captures = [];
    compiled.groups.forEach(function (g) {
      var c = m.caps[g.index];
      if (!c || c.start > line.length || c.end > line.length) return; // took no part
      if (c.start === 0 && c.end === 0 && m.start > 0) return;
      var raw = line.slice(c.start, c.end);
      captures.push({ field: g.field, type: g.type, raw: raw, value: coerce(raw, g.type, ctx.target), start: c.start, end: c.end });
    });
    captures.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    return { start: m.start, end: m.end, captures: captures };
  }

  function match(ctx, pattern, lines) {
    var compiled = compile(ctx, pattern);
    return lines.map(function (line) { return matchLine(ctx, compiled, line); });
  }

  // Types and parts of names the target ignores without saying so.
  function checkTypes(ctx, pattern) {
    return R.parse.tokens(pattern).filter(function (t) {
      return /[^\w@.[\]-]/.test(t.field || '') || (t.type && TYPES[ctx.target].indexOf(t.type) < 0);
    }).map(function (t) {
      var name = /^[\w@.[\]-]*/.exec(t.field || '')[0];
      if (name !== t.field) return { token: t.index, field: t.field, type: t.type || '', message: 'Logstash ignores "' + t.field.slice(name.length) + '", so ' + (name ? 'the field is called ' + name : 'this has no field name') + '.' };
      return {
        token: t.index, field: t.field, type: t.type,
        message: PRODUCT[ctx.target] + ' ignores ":' + t.type + '", so ' + t.field + ' stays text. It accepts ' +
          TYPES[ctx.target].map(function (x) { return ':' + x; }).join(', ').replace(/, ([^,]*)$/, ' and $1') + '.'
      };
    });
  }

  // Two names for the same regex (NUMBER and BASE10NUM) come out equal here.
  function canonical(ctx, pattern) {
    var regex = pattern, re = R.parse.tokenRe(), m, n = 0;
    while ((m = re.exec(regex)) && n++ < MAX_EXPANSIONS) {
      regex = regex.slice(0, m.index) + '(?:' + (lookup(ctx, m[1]) || '?' + m[1]) + ')' +
        (m[2] ? '<' + m[2] + ':' + (m[3] || '') + '>' : '') + regex.slice(m.index + m[0].length);
    }
    var before;
    do {
      before = regex;
      regex = regex.replace(/\(\?:(\(\?:(?:[^()\\[]|\\.|\[(?:[^\]\\]|\\.)*\])*\))\)/g, '$1');
      regex = unwrap(regex);
    } while (regex !== before);
    return regex;
  }

  // (?:(?:X)) becomes (?:X), for any X with balanced brackets.
  function unwrap(s) {
    for (var i = s.indexOf('(?:(?:'); i >= 0; i = s.indexOf('(?:(?:', i + 1)) {
      var inner = close(s, i + 3);
      if (inner > 0 && s[inner] === ')') return s.slice(0, i) + s.slice(i + 3, inner) + s.slice(inner + 1);
    }
    return s;
  }

  function close(s, i) { // index just past the group that opens at i
    var depth = 0;
    for (; i < s.length; i++) {
      if (s[i] === '\\') { i++; continue; }
      if (s[i] === '[') { var e = R.parse.classEnd(s, i); if (e > 0) i = e - 1; continue; }
      if (s[i] === '(') depth++;
      if (s[i] === ')' && --depth === 0) return i + 1;
    }
    return -1;
  }

  R.grok = {
    TYPES: TYPES, PRODUCT: PRODUCT, context: context, dispose: dispose, parseCustom: parseCustom,
    lookup: lookup, expand: expand, compile: compile, match: match, matchLine: matchLine,
    search: search, checkTypes: checkTypes, canonical: canonical, error: grokError
  };
})(globalThis.Regrok = globalThis.Regrok || {});
