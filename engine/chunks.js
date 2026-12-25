/*
 * chunks.js: cuts one log line into pieces such as a timestamp, "[main]",
 * "status=200", "sshd[2453]:" or a plain word, and says what kind each one is.
 */
(function (R) {
  'use strict';

  // Dates, most specific first. `grok` holds the pattern, with @ for the field.
  var DATES = [
    { js: /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)? [+-]\d\d:?\d\d(?!:?\d)/, grok: '(?<@>%{TIMESTAMP_ISO8601} %{ISO8601_TIMEZONE})' },
    { js: /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?(?!:?\d)/, grok: '%{TIMESTAMP_ISO8601:@}' },
    { js: /^\d\d\/[A-Z][a-z]{2}\/\d{4}:\d\d:\d\d:\d\d [+-]\d{4}/, grok: '%{HTTPDATE:@}' },
    { js: /^[A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d\d:\d\d:\d\d(?:\.\d+)? \d{4}/, grok: '(?<@>%{DAY} %{MONTH} +%{MONTHDAY} %{TIME} %{YEAR})' },
    { js: /^[A-Z][a-z]{2} [A-Z][a-z]{2} +\d{1,2} \d\d:\d\d:\d\d [A-Z]{3,4} \d{4}/, grok: '%{DATESTAMP_OTHER:@}' },
    { js: /^[A-Z][a-z]{2} +\d{1,2} \d\d:\d\d:\d\d(?:\.\d+)?(?!:?\d)/, grok: '%{SYSLOGTIMESTAMP:@}' },
    { js: /^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d(?:[.,]\d+)?/, grok: '(?<@>%{YEAR}/%{MONTHNUM}/%{MONTHDAY} %{TIME})' },
    { js: /^\d\d?[-\/ ][A-Z][a-z]{2}[-\/ ]\d{4}[ :]\d\d:\d\d:\d\d(?:[.,]\d+)?/, grok: '(?<@>%{MONTHDAY}[-/ ]%{MONTH}[-/ ]%{YEAR}[ :]%{TIME})' },
    { js: /^\d\d?[-\/.]\d\d?[-\/.]\d{4} \d\d:\d\d:\d\d(?:[.,]\d+)?/, grok: '%{DATESTAMP:@}' },
    { js: /^[IWEF]\d{4} \d\d:\d\d:\d\d\.\d+/, grok: '(?<level>[IWEF])(?<@>%{MONTHNUM}%{MONTHDAY} %{TIME})', extra: 'level' },
    { js: /^\d\d\/\d\d\/\d{4}-\d\d:\d\d:\d\d(?:[.,]\d+)?/, grok: '(?<@>%{MONTHNUM}/%{MONTHDAY}/%{YEAR}-%{TIME})' },
    { js: /^\d\d:\d\d:\d\d(?:[.,]\d+)?(?!:?\d)/, grok: '%{TIME:@}' }
  ];
  var ZONE = /^ (?:UTC|GMT|MSK|CES?T|EES?T|WES?T|[A-Z]{1,2}ST|[A-Z]{1,2}DT)(?= |\]|$)/;

  var LEVEL = R.pick.BY_NAME.LOGLEVEL.re;
  // Levels that %{LOGLEVEL} does not know.
  var LEVELISH = /^(?:LOG|DETAIL|HINT|STATEMENT|CONTEXT|PANIC|VERBOSE|CRITICAL|FINE|FINER|FINEST|CONFIG|OFF|PASS|FAIL)$/;
  var IP = R.pick.BY_NAME.IP.re;
  var METHOD = /^(?:GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS|CONNECT|TRACE)$/;
  var NUM = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
  var UNIT = /^([+-]?\d+(?:\.\d+)?)(ms|us|µs|ns|s|sec|%|[KMGT]?i?B|kb|mb|gb|°?[CF])$/;

  function date(s) {
    for (var i = 0; i < DATES.length; i++) {
      var m = DATES[i].js.exec(s);
      if (!m) continue;
      var z = ZONE.exec(s.slice(m[0].length));
      return { kind: 'date' + i + (z ? 'z' : ''), text: m[0] + (z ? z[0] : ''), date: DATES[i], zone: !!z };
    }
    return null;
  }
  function wholeDate(s) { var d = date(s); return d && d.text === s ? d : null; }

  // Values stuck together, such as 28151#0 or outside:10.0.0.1/443, cut into
  // [{ type: n number, i address, w word, or the text between }]. Null when
  // the pieces don't clearly mean something on their own.
  function glued(t) {
    if (t.length > 120 || /^(?:\d\d?(?::\d\d)+|\d+\/\d+\/\d{2,}|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/.test(t) || R.pick.BY_NAME.MAC.re.test(t) || wholeDate(t)) return null;
    var parts = (t.match(/[\w.-]+(?:\$[\w.]+)*|[^\w.-]+/g) || []).map(function (x) {
      return { text: x, type: !/[A-Za-z0-9]/.test(x) ? 'sep' : IP.test(x) ? 'i' : NUM.test(x) ? 'n' : 'w' };
    });
    if (parts.length < 2 || parts.length > 15 || !parts.some(function (p) { return p.type === 'n' || p.type === 'i'; })) return null;
    // a/b/12 is a path: only numbers and addresses are separate around a slash.
    var path = parts.some(function (p, i) { return p.text === '/' && [parts[i - 1], parts[i + 1]].some(function (q) { return !q || q.type === 'w'; }); });
    return path ? null : parts;
  }

  // What a bare word is. `kind` decides which chunks can share a column.
  function classify(t) {
    if (t === '-') return { kind: 'dash' };
    if (t === '/') return { kind: 'path' };
    if (!/[A-Za-z0-9]/.test(t)) return { kind: 'mark:' + t };
    if (LEVEL.test(t)) return { kind: 'level' };
    if (METHOD.test(t)) return { kind: 'method' };
    if (IP.test(t)) return { kind: 'ip' };
    if (NUM.test(t)) return { kind: 'num' };
    if (UNIT.test(t)) return { kind: 'unit:' + UNIT.exec(t)[2] };
    if (R.pick.BY_NAME.UUID.re.test(t)) return { kind: 'uuid' };
    if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(t)) return { kind: 'url' };
    if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(t)) return { kind: 'email' };
    var m = /^([0-9A-Fa-f.:]+)([:#])(\d{1,5})$/.exec(t);
    if (m && IP.test(m[1])) return { kind: 'ipport' + m[2], parts: [m[1], m[3]] };
    if (/^\/\S*$/.test(t)) return { kind: 'path' };
    m = /^(\d+):([A-Za-z][\w-]*)$/.exec(t);
    if (m) return { kind: 'pidrole', parts: [m[1], m[2]] };
    m = /^([\w.\/-]+\.\w{1,5}):(\d+)$/.exec(t);
    if (m) return { kind: 'fileline', parts: [m[1], m[2]] };
    m = /^(\w[\w.-]*)@(\w[\w-]*)$/.exec(t);
    if (m) return { kind: 'at', parts: [m[1], m[2]] };
    m = /^(\w[\w.-]*)\/(\w[\w.-]*)$/.exec(t);
    if (m) return { kind: 'pair', parts: [m[1], m[2]] };
    m = glued(t);
    if (m) return { kind: 'glued:' + m.map(function (p) { return p.type === 'sep' ? p.text : p.type; }).join(''), glued: m };
    return { kind: 'word' };
  }

  var CLOSE = { '[': ']', '(': ')', '<': '>', '{': '}' };

  function box(s) {
    var end = CLOSE[s[0]] ? s.indexOf(CLOSE[s[0]], 1) : -1;
    if (end < 2 || end > 160 || /[[(<]/.test(s.slice(1, end).replace(/\([^()]*\)/g, ''))) return null;
    if (s[0] === '{' && !/^\w+$/.test(s.slice(1, end))) return null;
    if (!/^(?:[:,]?(?:\s|$)|[[(<])/.test(s.slice(end + 1))) return null;
    var tail = /^[:,]?/.exec(s.slice(end + 1))[0];
    return { kind: 'box' + s[0] + tail, text: s.slice(0, end + 1 + tail.length), inner: s.slice(1, end), open: s[0], close: CLOSE[s[0]] + tail };
  }

  function pair(s) {
    var m = /^([A-Za-z_][\w.\-\/]*)=("(?:[^"\\]|\\.)*"|[^\s,;]*)([,;]?)/.exec(s);
    if (!m) return null;
    var q = m[2][0] === '"' && m[2].length > 1;
    return { kind: 'kv', text: m[0], key: m[1], inner: q ? m[2].slice(1, -1) : m[2], quoted: q, after: m[3] };
  }

  function word(s) {
    var w = /^\S+/.exec(s)[0], c;
    var m = /^([\w.\/@$-]*[A-Za-z][\w.\/@$-]*?)(?:\[(\d+)\])?:$/.exec(w);
    if (m) {
      if (LEVEL.test(m[1]) || LEVELISH.test(m[1])) return { kind: 'level:', text: w, inner: m[1] };
      if (!m[2] && /^(?=.*\d)[0-9A-Fa-f]{6,}$/.test(m[1])) return { kind: 'id:', text: w, inner: m[1] };
      return { kind: 'prog', text: w, inner: m[1], pid: m[2] || null };
    }
    m = /^[[(]/.test(w) ? null : /^(.*?[^,;:\])])([,;:\])]+)$/.exec(w);
    // The bracket that closes one inside the word belongs to the word.
    if (m && /^[\])]/.test(m[2]) && m[1].indexOf(m[2][0] === ')' ? '(' : '[') >= 0) m = null;
    c = classify(m ? m[1] : w);
    c.core = m ? m[1] : w;
    c.end = m ? m[2] : '';
    c.text = w;
    c.kind += c.end;
    return c;
  }

  // [{ sep, text, kind, ... }]: sep is the space before the chunk.
  function chunks(line) {
    var out = [], pos = 0;
    for (;;) {
      var sep = /^\s*/.exec(line.slice(pos))[0];
      pos += sep.length;
      if (pos >= line.length) return out;
      var s = line.slice(pos), q = /^"((?:[^"\\]|\\.)*)"/.exec(s);
      var pri = pos === 0 && /^<\d{1,3}>(?=[A-Z\d])/.exec(s);
      var c = (pri ? { kind: 'pri', text: pri[0], inner: pri[0].slice(1, -1) } : null) || date(s) || (q ? { kind: 'quote', text: q[0], inner: q[1] } : null) || box(s) || pair(s) || word(s);
      c.sep = sep;
      out.push(c);
      pos += c.text.length;
    }
  }

  // Words that announce the value after them and are not values themselves.
  var LABEL = /^(?:client|user|from|to|port|pid|tid|host|src|dst|source|destination|status|took|in|size|bytes|session|request|query|peer|remote|local|server|address|for|by|id|job|code|time|duration|elapsed)[:=]?$/;
  var NAMELESS = /^(?:in|from|to|for|took|by)$/;

  // The space before one column of chunks, as pattern text.
  function gap(cs) {
    var first = cs[0].sep, same = cs.every(function (c) { return c.sep === first; });
    if (!same && cs.some(function (c) { return !c.sep; })) return '\\s*';
    return same && first.length <= 1 ? (first === '\t' ? '\\t' : first) : '\\s+';
  }

  // Kinds that say something by themselves. A plain word does not.
  function strong(c) { return !/^word/.test(c.kind); }
  function structural(c) { return /^(?:date|level|box|quote|prog|kv|method|id:)/.test(c.kind); }
  function prose(c) { return /^word/.test(c.kind) && /^[A-Za-z][a-z]*'?[a-z]*$/.test(c.core); }

  // Kinds that may share a column even though they differ.
  function family(c) {
    var end = c.end || '', k = end ? c.kind.slice(0, -end.length) : c.kind;
    if (/^(?:word|ip|num|uuid|path|dash|email|url|pair|at|fileline|pidrole|method|glued:.*)$/.test(k)) return 'plain' + end;
    if (/^mark:.$/.test(k)) return 'mark' + end;
    return c.kind === 'kv' ? 'kv:' + c.key + c.after : c.kind;
  }

  R.chunks = {
    chunks: chunks, classify: classify, date: date, wholeDate: wholeDate, strong: strong,
    structural: structural, prose: prose, family: family, gap: gap, LABEL: LABEL, NAMELESS: NAMELESS,
    LEVEL: LEVEL, LEVELISH: LEVELISH, IP: IP, METHOD: METHOD, NUM: NUM, UNIT: UNIT
  };
})(globalThis.Regrok = globalThis.Regrok || {});
