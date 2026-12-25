/*
 * fields.js: turns one column of values into pattern text with a plain name,
 * such as %{IP:client_ip} or "%{DATA:user_agent}".
 *
 * The pattern has to fit lines that were not pasted, so a value that is the
 * same on every line still becomes a field and not fixed text.
 */
(function (R) {
  'use strict';

  var C = R.chunks;
  function esc(s) { return R.parse.escapeText(s); }

  function namer() {
    var used = {}, order = 0;
    return {
      seen: function (n) { return !!used[n]; },
      take: function (name) {
        order++;
        var base = name || 'field_' + order, n = base, k = 2;
        while (used[n]) n = base + '_' + k++;
        used[n] = 1;
        return n;
      }
    };
  }

  function clean(key) { return key.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'field'; }

  var KNOWN = [
    [/^(?:USD|EUR|GBP|INR|JPY|CNY|CHF|AUD|CAD|SGD|SEK|NOK|DKK|BRL|ZAR|AED)$/, 'currency'],
    [/^(?:ok|success(?:ful)?|succeeded|complete[d]?|fail(?:ed|ure)?|pending|declined|refused|approved|paid|refunded|cancel?led|normal|active|inactive|open|closed|running|stopped|offline|online|started|finished|warning|critical|error|timeout|processed|rejected|settled)$/i, 'status'],
    [/^(?:(?:web|api|db|app|host|srv|server|node|cache|proxy|lb|mail|mx|gw|gateway|fw|firewall|router|worker|prod|staging)[a-z]*[-_.]?\d+[\w.-]*|[a-z0-9-]+(?:\.[a-z0-9-]+)+\.?)$/i, 'host'],
    [/^(?:TCP|UDP|ICMP|HTTPS?|TLS|SSH)$/i, 'protocol'],
    [/^(?:stdout|stderr)$/, 'stream'],
    [/^(?:main|.*(?:exec|thread|worker|pool|sched|executor).*)$/i, 'thread']
  ];
  function known(values) {
    for (var i = 0; i < KNOWN.length; i++) {
      if (values.every(function (v) { return KNOWN[i][0].test(v); })) return KNOWN[i][1];
    }
    // TXN-1001, TXN-1002: named after the part that stays the same
    var p = /^([A-Za-z]{2,})[-_]?\d+$/.exec(values[0]);
    var same = p && new RegExp('^' + p[1] + '[-_]?\\d+$');
    return same && values.every(function (v) { return same.test(v); }) ? p[1].toLowerCase() + '_id' : null;
  }

  function accepts(name, values) { return values.every(function (v) { return R.pick.BY_NAME[name].re.test(v); }); }

  // Some lines have "-" or nothing where the others have a value.
  function wrapEmpty(piece, values, real) {
    if (!real.length || real.length === values.length) return piece;
    return values.indexOf('-') >= 0 ? '(?:-|' + piece + ')' : '(?:' + piece + ')?';
  }

  function number(values, name, names) {
    var whole = values.every(function (v) { return /^[+-]?\d+$/.test(v); });
    // Leading zeros or very long numbers are ids: converting would change them.
    var keep = name === 'timestamp' || values.some(function (v) { return /^[+-]?0\d/.test(v) || v.length > 15; });
    return '%{' + (whole ? 'INT' : 'NUMBER') + ':' + names.take(name) + (keep ? '' : whole ? ':int' : ':float') + '}';
  }

  function dateField(c, where) {
    if (c.date.extra) where.names.take(c.date.extra);
    var name = where.names.take(where.label ? clean(where.label) : 'timestamp');
    if (!c.zone) return c.date.grok.replace('@', name);
    var inner = c.date.grok.indexOf('(?<@>') === 0 ? c.date.grok.slice(5, -1) : c.date.grok.replace(':@', '');
    return '(?<' + name + '>' + inner + ' [A-Z]{3,4})';
  }

  /*
   * One field. values: its text on each line.
   * where: { names, label: what the log calls it, box: inside brackets }
   */
  function field(values, where) {
    var names = where.names, real = values.filter(function (v) { return v !== '-' && v !== ''; });
    var set = real.length ? real : values, d = set.map(C.wholeDate);
    var is = function (re) { return set.every(function (v) { return re.test(v); }); };
    if (d.every(function (x) { return x && x.kind === d[0].kind; })) return wrapEmpty(dateField(d[0], where), values, real);

    var name = where.label && !is(C.METHOD) ? clean(where.label) : null;
    if (is(C.UNIT)) {
      var unit = C.UNIT.exec(set[0])[2];
      if (set.every(function (v) { return C.UNIT.exec(v)[2] === unit; })) {
        name = name || (/^(?:ms|us|µs|ns|s|sec)$/.test(unit) ? 'duration_' + unit.replace('µ', 'u')
          : unit === '%' ? 'percent' : /B$/i.test(unit) ? 'size_' + unit.toLowerCase() : null);
        return wrapEmpty(number(set.map(function (v) { return C.UNIT.exec(v)[1]; }), name, names) + esc(unit), values, real);
      }
    }
    if (is(C.NUM)) {
      if (!name) {
        var web = names.seen('method') || names.seen('path');
        if (web && !names.seen('status') && is(/^[1-5]\d\d$/)) name = 'status';
        else if (where.box === '[' && !names.seen('pid') && is(/^\d{1,7}$/)) name = 'pid';
        else if (!names.seen('timestamp') && is(/^1\d{9}(?:\d{3})?(?:\.\d+)?$/)) name = 'timestamp';
        else if (web && names.seen('status') && !names.seen('bytes') && is(/^\d+$/)) name = 'bytes';
      }
      return wrapEmpty(number(set, name, names), values, real);
    }
    if (set.some(function (v) { return /\s/.test(v); })) return wrapEmpty('%{DATA:' + names.take(name) + '}', values, real);

    var grok = R.pick.forValues(set, name || (where.box ? 'name' : ''));
    if (!name) {
      if (is(C.LEVEL)) name = 'level';
      else if (set.every(function (v) { return C.LEVEL.test(v) || C.LEVELISH.test(v); })) name = 'level';
      else if (is(C.METHOD)) name = 'method';
      else if (is(C.IP)) name = names.seen('client_ip') ? 'ip' : 'client_ip';
      else if (grok === 'UUID') name = 'request_id';
      else if (grok === 'EMAILADDRESS') name = 'email';
      else if (grok === 'URI') name = 'url';
      else if (is(/^\//)) name = 'path';
      else if (is(/^(?:[a-z][\w$]*\.){2,}[A-Za-z$_][\w$]*$/)) name = 'logger';
      else name = known(set);
      if (name === 'host' && where.box === '[' && !is(/\./)) name = 'thread';
    }

    // Choose for the kind of field, so values that were not pasted fit too.
    if (name === 'path') grok = !names.seen('method') && is(/^\/[^?]*$/) ? 'UNIXPATH' : 'URIPATHPARAM';
    else if (name === 'level') grok = is(C.LEVEL) ? 'LOGLEVEL' : 'WORD';
    else if (name === 'host' && !is(C.IP)) grok = 'HOSTNAME';
    else if (name === 'logger' && accepts('JAVACLASS', set)) grok = 'JAVACLASS';
    else if (!grok || /^(?:HOSTNAME|USER|JAVACLASS|URIPATH|TIME)$/.test(grok)) grok = 'NOTSPACE';
    if (/^(?:URIPATHPARAM|UNIXPATH|HOSTNAME)$/.test(grok) && !accepts(grok, set)) grok = 'NOTSPACE';
    if (where.box && /^(?:WORD|NOTSPACE)$/.test(grok)) grok = 'DATA';
    return wrapEmpty('%{' + grok + ':' + names.take(name) + '}', values, real);
  }

  // The value of key=value.
  function value(values, names, key) {
    var cs = bare(values), glue = cs.every(function (c) { return c.glued && c.kind === cs[0].kind; });
    return glue ? pieces(cs, names, null) : field(values, { names: names, label: key });
  }

  function bare(values) {
    return values.map(function (v) { return Object.assign(/\s/.test(v) ? { kind: 'text' } : C.classify(v), { core: v, text: v, end: '' }); });
  }

  // The text inside brackets: "pid 1201:tid 1399", "client 10.0.0.1:80", "core:error"
  function boxed(values, names, open) {
    // Padded, as in "[ 512]" or "[INFO ]".
    var before = values.some(function (v) { return /^\s/.test(v); }), after = values.some(function (v) { return /\s$/.test(v); });
    if (before || after) return (before ? '\\s*' : '') + boxed(values.map(function (v) { return v.trim(); }), names, open) + (after ? '\\s*' : '');
    var split = values.map(function (v) { return v.split(/:(?=[a-z]+ )/); });
    var labels = split[0].map(function (x) { var m = /^([a-z]+) \S+$/.exec(x); return m && m[1]; });
    var labelled = labels.every(Boolean) && split.every(function (p) {
      return p.length === labels.length && p.every(function (x, i) { return x.indexOf(labels[i] + ' ') === 0 && !/\s/.test(x.slice(labels[i].length + 1)); });
    });
    if (labelled) {
      return labels.map(function (label, i) {
        return label + ' ' + column(bare(split.map(function (p) { return p[i].slice(label.length + 1); })), names, { label: label });
      }).join(':');
    }
    var key = values.map(function (v) { return /^([A-Za-z]\w*): (\S.*)$/.exec(v); });
    if (key.every(function (m) { return m && m[1] === key[0][1]; })) {
      return key[0][1] + ': ' + column(bare(key.map(function (m) { return m[2]; })), names, { label: key[0][1].toLowerCase(), box: open });
    }
    if (values.some(function (v) { return /\s/.test(v); })) {
      var inside = R.template.all(values.map(C.chunks), names);
      if (inside) return inside;
    }
    var two = values.map(function (v) { return /^([\w-]+):([\w-]+)$/.exec(v); });
    if (two.every(function (m) { return m && C.LEVEL.test(m[2]); })) {
      return field(two.map(function (m) { return m[1]; }), { names: names, label: 'module' }) + ':' +
        field(two.map(function (m) { return m[2]; }), { names: names });
    }
    return column(bare(values), names, { box: open });
  }

  // Values stuck together, all cut the same way: a field for each.
  function pieces(cs, names, label) {
    var n = cs[0].glued.length;
    return cs[0].glued.map(function (p, i) {
      if (p.type === 'sep') return esc(p.text);
      var v = cs.map(function (c) { return c.glued[i].text; }), before = cs[0].glued[i - 1], left = cs[0].glued[i - 2], after = cs[0].glued[i + 1];
      if (p.type === 'w' && after && after.text === ':' && /^(?:[a-z]*id|port|client|user|line)$/.test(v[0]) && v.every(function (x) { return x === v[0]; })) return esc(v[0]);
      var name = left && left.type === 'w' && before.text === ':' && /^(?:[a-z]*id|port|client|user|line)$/.test(left.text) ? left.text : null;
      if (p.type === 'n' && left && left.type === 'i') name = 'port';
      if (cs[0].kind === 'glued:n#n') name = i ? 'tid' : 'pid';
      if (n === 2 && label) name = label;
      var out = field(v, { names: names, label: name });
      return i < n - 1 ? out.replace('%{NOTSPACE:', '%{DATA:') : out;
    }).join('');
  }

  function quoted(values, names, label) {
    var real = values.filter(function (v) { return v !== '-' && v !== ''; }), set = real.length ? real : values;
    var req = set.map(function (v) { return /^([A-Z]+) (\S+)(?: HTTP\/(\d(?:\.\d)?))?$/.exec(v); });
    if (real.length === values.length && values.every(function (v) { return /^ipport/.test(C.classify(v).kind); })) return column(bare(values), names, {});
    if (real.length === values.length && req.every(function (m) { return m && C.METHOD.test(m[1]); })) {
      var out = '%{WORD:' + names.take('method') + '} %{NOTSPACE:' + names.take('path') + '}';
      var versions = req.filter(function (m) { return m[3]; }).length;
      if (!versions) return out;
      var ver = ' HTTP/%{NUMBER:' + names.take('http_version') + '}';
      return out + (versions === req.length ? ver : '(?:' + ver + ')?');
    }
    var name = label ? clean(label) : null;
    if (!name && names.seen('method')) {
      if (!names.seen('referrer') && set.every(function (x) { return x === '-' || /^https?:\/\//.test(x); })) name = 'referrer';
      else if (set.every(function (x) { return /^Mozilla|^\S+\/[\d.]/.test(x); })) name = 'user_agent';
    }
    return '%{DATA:' + names.take(name) + '}';
  }

  // One column of chunks, as pattern text. where: { label, box }
  function column(cs, names, where) {
    var c = cs[0], w = Object.assign({ names: names }, where);
    var inner = function (key) { return cs.map(function (x) { return x[key]; }); };
    if (c.date) return dateField(c, w);
    if (c.kind === 'pri') return '<%{NONNEGINT:' + names.take('priority') + ':int}>';
    if (c.kind === 'quote') return '"' + quoted(inner('inner'), names, w.label) + '"';
    if (/^box/.test(c.kind)) return esc(c.open) + boxed(inner('inner'), names, c.open) + esc(c.close);
    if (c.kind === 'level:') return field(inner('inner'), Object.assign(w, { label: 'level' })) .replace(/%\{(?!LOGLEVEL)\w+:/, '%{WORD:') + ':';
    if (c.kind === 'id:') return '%{WORD:' + names.take('queue_id') + '}:';
    if (c.kind === 'prog' && !inner('pid').some(Boolean) && inner('inner').every(function (v) { return /^(?:[a-z][\w$]*\.){2,}[A-Za-z$_][\w$]*$/.test(v); })) {
      return '%{JAVACLASS:' + names.take('logger') + '}:';
    }
    if (c.kind === 'prog') {
      var pids = inner('pid').filter(Boolean).length;
      var program = '(?<' + names.take('program') + '>[^\\s\\[:]+)';
      // Programs usually log a pid, so allow one even if no pasted line has it.
      var pid = '\\[%{POSINT:' + names.take('pid') + ':int}\\]';
      return program + (pids === cs.length ? pid : '(?:' + pid + ')?') + ':';
    }
    var end = esc(c.end || '');
    if (/^mark/.test(c.kind)) {
      return cs.every(function (x) { return x.text === c.text; }) ? esc(c.text) : '%{NOTSPACE:' + names.take(null) + '}';
    }
    if (cs.every(function (x) { return x.parts && x.kind === c.kind; })) {
      var b = cs.map(function (x) { return x.parts[1]; });
      if (/^ipport/.test(c.kind)) {
        var ip = !w.label ? (names.seen('client_ip') ? 'ip' : 'client_ip') : /ip$/.test(w.label) ? w.label : clean(w.label) + '_ip';
        return '%{IP:' + names.take(ip) + '}' + c.kind[6] + '%{POSINT:' + names.take('port') + ':int}' + end;
      }
      if (/^fileline/.test(c.kind)) return '(?<' + names.take('file') + '>[^\\s:]+):%{INT:' + names.take('line') + ':int}' + end;
      if (/^pidrole/.test(c.kind)) return '%{POSINT:' + names.take('pid') + ':int}:%{' + (end ? 'DATA' : 'NOTSPACE') + ':' + names.take('role') + '}' + end;
      if (/^at/.test(c.kind)) return '%{USER:' + names.take('user') + '}@%{WORD:' + names.take('database') + '}' + end;
      if (/^pair/.test(c.kind)) return '(?<' + names.take(null) + '>[^\\s/]+)/%{' + (end ? 'DATA' : 'NOTSPACE') + ':' + names.take(known(b)) + '}' + end;
    }
    if (cs.every(function (x) { return x.glued && x.kind === c.kind; })) return pieces(cs, names, w.label) + end;
    var piece = field(inner('core'), w);
    // Before a comma or bracket, NOTSPACE would swallow it and back up.
    return (end ? piece.replace('%{NOTSPACE:', '%{DATA:') : piece) + end;
  }

  R.fields = { namer: namer, clean: clean, field: field, column: column, value: value };
})(globalThis.Regrok = globalThis.Regrok || {});
