/*
 * edit.js: changes one field of a pattern and leaves the rest as written.
 * A field is either %{NAME:field:type} or an inline group (?<field>...).
 */
(function (R) {
  'use strict';

  // [{ field, type, name, kind: 'token' | 'group', start, end }] in reading order.
  function fields(pattern) {
    var out = R.parse.tokens(pattern).filter(function (t) { return t.field; }).map(function (t) {
      return { kind: 'token', field: t.field, type: t.type, name: t.name, start: t.start, end: t.end };
    });
    try {
      (function walk(tree) {
        tree.alts.forEach(function (alt) {
          alt.forEach(function (n) {
            if (n.kind !== 'group') return;
            var m = /^\(\?<([^=!>][^>]*)>$|^\(\?'([^']*)'$/.exec(n.open);
            if (m) out.push({ kind: 'group', field: m[1] || m[2], type: null, name: null, start: n.start, end: n.start + n.open.length });
            walk(n);
          });
        });
      })(R.parse.parse(pattern));
    } catch (e) { /* a pattern that can't be read has only its tokens */ }
    return out.sort(function (a, b) { return a.start - b.start; });
  }

  function change(pattern, field, make) {
    var hits = fields(pattern).filter(function (f) { return f.field === field; });
    return hits.reverse().reduce(function (p, f) { return p.slice(0, f.start) + make(f) + p.slice(f.end); }, pattern);
  }

  // Why a name can't be used, or null.
  function nameProblem(pattern, field, name) {
    if (!name) return 'Give the field a name.';
    if (!/^(?:[A-Za-z0-9_@][A-Za-z0-9_.@-]*|(?:\[[A-Za-z0-9_@.-]+\])+)$/.test(name)) return 'Use letters, digits, _ and dots only.';
    if (name !== field && fields(pattern).some(function (f) { return f.field === name; })) return 'Another field is already called ' + name + '.';
    return null;
  }

  function rename(pattern, field, name) {
    return change(pattern, field, function (f) { return f.kind === 'group' ? '(?<' + name + '>' : R.parse.tokenText(f.name, name, f.type); });
  }
  function setType(pattern, field, type) {
    return change(pattern, field, function (f) { return f.kind === 'group' ? pattern.slice(f.start, f.end) : R.parse.tokenText(f.name, f.field, type || null); });
  }
  function setPattern(pattern, field, name) {
    return change(pattern, field, function (f) { return f.kind === 'group' ? pattern.slice(f.start, f.end) : R.parse.tokenText(name, f.field, f.type); });
  }
  // The text still has to be there, but it isn't kept.
  function drop(pattern, field) {
    return change(pattern, field, function (f) { return f.kind === 'group' ? '(?:' : R.parse.tokenText(f.name); });
  }

  R.edit = { fields: fields, nameProblem: nameProblem, rename: rename, setType: setType, setPattern: setPattern, drop: drop };
})(globalThis.Regrok = globalThis.Regrok || {});
