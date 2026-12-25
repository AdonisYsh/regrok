/*
 * explain.js: says what each piece of a pattern does, in plain words.
 */
(function (R) {
  'use strict';

  var MORE = {
    POSINT: 'a whole number above zero', NONNEGINT: 'a whole number, zero or more', BASE16NUM: 'a hexadecimal number',
    BASE10NUM: 'a number, with or without decimals', SPACE: 'any amount of space, or none', QS: 'text in quotes, quotes included',
    USERNAME: 'a user name: letters, digits, dot, dash and _', DAY: 'a day name such as Mon', MONTH: 'a month name such as Mar',
    MONTHNUM: 'a month number', MONTHDAY: 'a day of the month', YEAR: 'a year', HOUR: 'an hour', MINUTE: 'minutes', SECOND: 'seconds',
    TZ: 'a time zone such as UTC', DATE: 'a date like 12/31/2026 or 31/12/2026', SYSLOGHOST: 'an IP address or a host name',
    SYSLOGPROG: 'a program name, with its process id if there is one', PROG: 'a program name',
    SYSLOGBASE: 'the start of a syslog line: date, host and program', SYSLOGLINE: 'a whole syslog line',
    COMMONAPACHELOG: 'a whole web access log line (common format)', COMBINEDAPACHELOG: 'a whole web access log line (combined format)',
    HTTPD_COMMONLOG: 'a whole web access log line (common format)', HTTPD_COMBINEDLOG: 'a whole web access log line (combined format)',
    HTTPD_ERRORLOG: 'a whole Apache error log line', URIHOST: 'a host, with a port if there is one', URIPROTO: 'the start of a web address, such as https',
    URIQUERY: 'the part of a web address after ?', EMAILLOCALPART: 'the part of an email address before @', TTY: 'a terminal name'
  };

  var ATOMS = {
    '^': 'the start of the line', '$': 'the end of the line', '.': 'any one character', '\\b': 'the edge of a word',
    '\\d': 'a digit', '\\D': 'anything but a digit', '\\w': 'a letter, digit or _', '\\W': 'anything but a letter, digit or _',
    '\\s': 'space', '\\S': 'anything but space', '\\h': 'a hexadecimal digit', '\\A': 'the start of the text', '\\z': 'the end of the text', '\\Z': 'the end of the text'
  };

  function times(q) {
    if (!q) return '';
    if (q[0] === '?') return ', if there is one';
    if (q[0] === '*') return ', any number of times or not at all';
    if (q[0] === '+') return ', one or more times';
    var m = /^\{(\d*)(,?)(\d*)\}/.exec(q);
    if (!m) return '';
    if (!m[2]) return ', ' + m[1] + ' times';
    return !m[3] ? ', ' + (m[1] || 0) + ' or more times' : ', ' + (m[1] || 0) + ' to ' + m[3] + ' times';
  }

  function literal(value) {
    if (/^ +$/.test(value)) return value.length === 1 ? 'a space' : value.length + ' spaces';
    if (value === '\t') return 'a tab';
    return 'the text "' + value.replace(/\t/g, '\\t') + '"';
  }

  function named(ctx, name) {
    if (Object.prototype.hasOwnProperty.call(ctx.custom, name)) return 'your own pattern ' + name;
    var p = R.pick.BY_NAME[name];
    if (p) return p.plain;
    if (MORE[name]) return MORE[name];
    return R.grok.lookup(ctx, name) === null ? null : 'Elastic\'s ' + name + ' pattern';
  }

  function typed(type, target) {
    if (!type) return '';
    if (R.grok.TYPES[target].indexOf(type) < 0) return '';
    return { int: ', kept as a whole number', long: ', kept as a whole number', float: ', kept as a decimal number', double: ', kept as a decimal number', boolean: ', kept as true or false' }[type];
  }

  /*
   * Returns [{ text, say, field, inside: [...] , problem }]
   * text is the piece as written; inside holds the pieces of a group.
   */
  function explain(ctx, pattern) {
    return sequence(ctx, R.parse.parse(pattern));
  }

  function sequence(ctx, tree) {
    if (tree.alts.length === 1) return pieces(ctx, tree.alts[0]);
    return tree.alts.map(function (alt, i) {
      return { text: alt.map(function (n) { return n.text; }).join(''), say: i ? 'or:' : 'either:', inside: pieces(ctx, alt) };
    });
  }

  function pieces(ctx, nodes) {
    var out = [], text = null;
    nodes.forEach(function (n) {
      if ((n.kind === 'lit' || n.kind === 'space') && !n.q) {
        if (!text) out.push(text = { text: '', value: '' });
        text.text += n.text;
        text.value += n.ch;
        text.say = literal(text.value);
        return;
      }
      text = null;
      out.push(one(ctx, n));
    });
    out.forEach(function (p) { delete p.value; });
    return out;
  }

  function one(ctx, n) {
    var body = n.text.slice(0, n.text.length - n.q.length);
    if (n.kind === 'tok') {
      var what = named(ctx, n.name);
      if (!what) return { text: n.text, say: 'there is no pattern called ' + n.name, field: n.field, problem: true };
      return { text: n.text, say: what + times(n.q) + (n.field ? '' : ', not kept') + (n.field ? typed(n.type, ctx.target) : ''), field: n.field };
    }
    if (n.kind === 'group') {
      var name = /^\(\?<([^=!>][^>]*)>|^\(\?'([^']*)'/.exec(n.open), inside = sequence(ctx, { alts: n.alts });
      if (/^\(\?[a-z-]+$/.test(n.open)) return { text: n.text, say: /i/.test(n.open) ? 'ignore upper and lower case from here' : 'a matching option' };
      var say = { '(?=': 'must be followed by', '(?!': 'must not be followed by', '(?<=': 'must come right after', '(?<!': 'must not come right after' }[n.open];
      if (!say) say = /^\?/.test(n.q) ? 'if it is there' : n.q ? 'this group' + times(n.q) : n.alts.length > 1 ? 'one of these' : 'these pieces together';
      return { text: n.text, say: say, field: name ? name[1] || name[2] : undefined, inside: inside };
    }
    if (n.kind === 'class') return { text: n.text, say: (body[1] === '^' ? 'one character that is not in ' : 'one character out of ') + body.replace(/^\[\^?/, '').slice(0, -1) + times(n.q) };
    if (n.kind === 'atom') {
      if (n.text === '\\s+') return { text: n.text, say: 'any amount of space' };
      if (n.text === '\\s*') return { text: n.text, say: 'any amount of space, or none' };
      if (/^\.\*/.test(n.text)) return { text: n.text, say: 'anything' };
      return { text: n.text, say: (ATOMS[body] || 'the expression ' + body) + times(n.q) };
    }
    return { text: n.text, say: literal(n.ch) + times(n.q) };
  }

  R.explain = { explain: explain, named: named };
})(globalThis.Regrok = globalThis.Regrok || {});
