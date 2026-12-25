/**
 * Finds the fixed words and the values around free text, as in
 * "refused, client: 10.0.0.1, server: shop"; `lists` is one array of
 * chunks (from chunks.js) per log line.
 */
(function (R) {
  'use strict';

  var C = R.chunks;
  function esc(s) { return R.parse.escapeText(s); }

  function kindOf(cs, labelled) {
    var c = cs[0], same = cs.every(function (x) { return x.text === c.text; });
    if (same && (/^(?:mark|dash)/.test(c.kind) || (c.kind === 'prog' && /^[A-Za-z]\w*:$/.test(c.text)) || (C.prose(c) && !labelled))) return 'text';
    if (c.kind === 'kv') return cs.every(function (x) { return x.kind === 'kv' && x.key === c.key && x.after === c.after && x.quoted === c.quoted; }) ? 'value' : null;
    if (c.kind === 'prog' || !cs.every(function (x) { return C.family(x) === C.family(c); })) return null;
    return cs.every(C.strong) || !cs.some(C.prose) ? 'value' : 'word';
  }

  function announces(col) {
    return col && col.kind === 'text' && (col.cs[0].kind === 'prog' || C.LABEL.test(col.cs[0].text));
  }

  function columns(lists, from, to) {
    var out = [], prev;
    for (var i = from; i < to; i++) {
      var cs = lists.map(function (list) { return list[i < 0 ? list.length + i : i]; });
      prev = { cs: cs, kind: kindOf(cs, announces(prev)) };
      out.push(prev);
    }
    return out;
  }

  function count(cols, kind) {
    return cols.filter(function (c) { return c.kind === kind; }).length;
  }

  function good(col) { return col.kind === 'text' || col.kind === 'value'; }

  // Two loose words side by side are a sentence, not two fields.
  function clear(cols) {
    return cols.every(function (c) { return c.kind !== null; }) &&
      !cols.some(function (c, i) { return c.kind === 'word' && i > 0 && cols[i - 1].kind === 'word'; });
  }

  // Fixed words only fit this one message, so they need enough values to be worth it.
  function worth(cols) {
    var need = cols.some(function (c) { return c.kind === 'text' && C.prose(c.cs[0]); }) ? 2 : 1;
    return count(cols, 'value') >= need;
  }

  function write(cols, names) {
    return cols.map(function (col, i) {
      var lead = i > 0 ? C.gap(col.cs) : '', c = col.cs[0];
      if (col.kind === 'text') return lead + esc(c.text);
      var label = null;
      if (i > 0 && announces(cols[i - 1])) label = cols[i - 1].cs[0].text.replace(/\W+$/, '');
      if (c.kind !== 'kv') return lead + R.fields.column(col.cs, names, { label: label && !C.NAMELESS.test(label) ? label : null });
      var piece = c.quoted ? '"%{DATA:' + names.take(R.fields.clean(c.key)) + '}"' : R.fields.value(col.cs.map(function (x) { return x.inner; }), names, c.key);
      if (c.after) piece = piece.replace(/%{NOTSPACE:/g, '%{DATA:');
      return lead + esc(c.key) + '=' + piece + esc(c.after);
    }).join('');
  }

  function all(lists, names) {
    var n = lists[0].length;
    if (!n || lists.some(function (l) { return l.length !== n; })) return null;
    var cols = columns(lists, 0, n);
    return clear(cols) && cols.some(function (c) { return c.kind === 'value' && c.cs.every(C.strong); }) ? write(cols, names) : null;
  }

  function around(lists, names) {
    var n = lists.reduce(function (min, l) { return Math.min(min, l.length); }, lists[0].length);
    if (lists.length < 3 || !n) return null;
    var head = [], tail = [], i, cols;
    if (lists.every(function (l) { return l.length === n; })) {
      cols = columns(lists, 0, n);
      if (clear(cols) && worth(cols)) return write(cols, names) + '\\s*$';
    }
    head = columns(lists, 0, n - 1);
    for (i = 0; i < head.length && good(head[i]);) i++;
    head = head.slice(0, i);
    if (!head.some(function (c) { return c.kind === 'text'; }) || !worth(head)) head = [];
    tail = columns(lists, 1 - n, 0);
    for (i = tail.length; i > head.length && good(tail[i - 1]);) i--;
    tail = tail.slice(i);
    // Free text needs a clear end, so start at fixed text, a bracket or a quote.
    while (tail.length && tail[0].kind !== 'text' && !/^(?:box|quote|kv)/.test(tail[0].cs[0].kind)) tail.shift();
    if (!worth(tail)) tail = [];
    if (!head.length && !tail.length) return null;
    var out = head.length ? write(head, names) + C.gap(lists.map(function (l) { return l[head.length]; })) : '';
    if (!tail.length) return out + '%{GREEDYDATA:' + names.take('message') + '}';
    var last = lists.map(function (l) { return l[l.length - tail.length - 1].text.slice(-1); });
    var comma = /^[,;]$/.test(last[0]) && last.every(function (c) { return c === last[0]; }) ? last[0] : '';
    return out + '%{DATA:' + names.take('message') + '}' + esc(comma) + C.gap(tail[0].cs) + write(tail, names) + '\\s*$';
  }

  R.template = { all: all, around: around };
})(globalThis.Regrok = globalThis.Regrok || {});
