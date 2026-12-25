// Breaks a working pattern in ways people really do. The first eight come from
// questions on discuss.elastic.co about patterns that don't match.
'use strict';

const spots = (src, re) => [...src.matchAll(re)].map((m) => m.index);
const cut = (src, at, len, put = '') => src.slice(0, at) + put + src.slice(at + len);
const token = /%\{(\w+)(:[^}]*)?\}/g;

// name: (pattern, pick) => broken pattern, or null when it doesn't apply
const breaks = {
  'bracket not escaped': (p, of) => { // both ends of a pair, as people write it
    const m = of([...p.matchAll(/\\\[((?:%\{[^}]*\}|[^\\\]])*)\\\]/g)]);
    return m && cut(p, m.index, m[0].length, '[' + m[1] + ']');
  },
  'token not closed': (p, of) => { const m = of([...p.matchAll(token)]); return m && cut(p, m.index + m[0].length - 1, 1); },
  'escaped twice': (p) => (/\\/.test(p) ? p.replace(/\\/g, '\\\\') : null),
  'quote escaped twice': (p) => (/"/.test(p) ? p.replace(/"/g, '\\\\"') : null),
  'space at the start': (p) => p.replace(/^\^?/, '^ '),
  'space at the end': (p) => p.replace(/\$?$/, ' $'),
  'one space too many': (p, of) => { const i = of(spots(p, /(?<=\S) (?=\S)/g)); return i === undefined ? null : cut(p, i, 1, '  '); },
  'one space missing': (p, of) => { const i = of(spots(p, /(?<=\}) (?=%)/g)); return i === undefined ? null : cut(p, i, 1); },
  'name misspelled': (p, of) => { const m = of([...p.matchAll(token)].filter((x) => x[1].length > 4)); return m && cut(p, m.index + 2, m[1].length, m[1].slice(0, 2) + m[1].slice(3)); },
  'lower case name': (p, of) => { const m = of([...p.matchAll(token)]); return m && cut(p, m.index + 2, m[1].length, m[1].toLowerCase()); },
  'number too strict': (p, of) => { const m = of([...p.matchAll(/%\{NUMBER/g)]); return m && cut(p, m.index, 8, '%{INT'); },
  'word too strict': (p, of) => { const m = of([...p.matchAll(/%\{(?:NOTSPACE|HOSTNAME|DATA|URIPATHPARAM)(?=:)/g)]); return m && cut(p, m.index, m[0].length, '%{WORD'); },
  'wrong date': (p, of) => { const m = of([...p.matchAll(/%\{(?:TIMESTAMP_ISO8601|HTTPDATE|SYSLOGTIMESTAMP)/g)]); return m && cut(p, m.index, m[0].length, /ISO/.test(m[0]) ? '%{HTTPDATE' : '%{TIMESTAMP_ISO8601'); },
  'field left out': (p, of) => { const m = of([...p.matchAll(/ %\{\w+:\w+(?::\w+)?\}(?= )/g)]); return m && cut(p, m.index, m[0].length); },
  'fields swapped': (p, of) => { const m = of([...p.matchAll(/(%\{\w+:\w+(?::\w+)?\}) (%\{\w+:\w+(?::\w+)?\})/g)].filter((x) => x[1].split(':')[0] !== x[2].split(':')[0])); return m && cut(p, m.index, m[0].length, m[2] + ' ' + m[1]); },
  'separator wrong': (p, of) => { const m = of([...p.matchAll(/(?<=\})[:;,/-](?=%)/g)]); return m && cut(p, m.index, 1, m[0] === ':' ? '-' : ':'); }
};
module.exports = { breaks };
