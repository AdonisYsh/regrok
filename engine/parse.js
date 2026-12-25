/*
 * parse.js: reads a grok pattern into pieces, keeping the exact place of each
 * piece in the source text, so a fix or an edit can replace one piece and
 * leave the rest untouched.
 */
(function (R) {
  'use strict';

  // %{NAME}, %{NAME:field}, %{NAME:field:type}. Real grok accepts lower case
  // names and any word after the last colon; whether the type means anything
  // depends on the target (see grok.js, checkTypes).
  var TOKEN_SRC = '%\\{([A-Za-z0-9_]+)(?::([^:{}]+))?(?::([A-Za-z]+))?\\}';

  function tokenRe(flags) { return new RegExp(TOKEN_SRC, flags || ''); }

  // Index just past a [...] class starting at i, or -1 when it never closes.
  function classEnd(s, i) {
    var j = i + 1;
    if (s[j] === '^') j++;
    if (s[j] === ']') j++; // a leading ] is an ordinary character
    for (; j < s.length; j++) {
      if (s[j] === '\\') { j++; continue; }
      if (s[j] === ']') return j + 1;
      if (s[j] === '[') {
        var posix = /^\[:\^?[a-z]+:\]/.exec(s.slice(j));
        if (posix) { j += posix[0].length - 1; continue; }
        var inner = classEnd(s, j);
        if (inner < 0) return -1;
        j = inner - 1;
      }
    }
    return -1;
  }

  function quantifierAt(s, i) {
    var m = /^(?:[*+?]|\{\d*,?\d*\})/.exec(s.slice(i));
    if (!m || m[0] === '{}' || m[0] === '{,}') return '';
    var more = /^[+?]/.exec(s.slice(i + m[0].length));
    return m[0] + (more ? more[0] : '');
  }

  function optional(q) { return /^(?:[*?]|\{0?,)/.test(q || ''); }

  /*
   * Returns { alts: [[node, ...], ...], bars: [index of each |] }.
   * node: { kind, start, end, text, q } where kind is
   *   tok (name, field, type), lit (one literal character), space,
   *   atom (\d, ., ^ ...), class, group (open, alts, bars)
   * Throws on unbalanced brackets.
   */
  function parse(src) {
    var pos = 0;

    function level(depth) {
      var alts = [[]], bars = [];
      while (pos < src.length) {
        var c = src[pos], start = pos, node = null, m;
        if (c === ')') {
          if (depth) return { alts: alts, bars: bars };
          throw fail('There is a ")" with no matching "(".', pos);
        }
        if (c === '|') { bars.push(pos); alts.push([]); pos++; continue; }
        if (c === '%' && (m = tokenRe().exec(src.slice(pos))) && m.index === 0) {
          pos += m[0].length;
          node = { kind: 'tok', name: m[1], field: m[2] || null, type: m[3] || null };
        } else if (c === '\\') {
          var n = src[pos + 1];
          m = /^\\(?:[pP]\{[^}]*\}|k<[^>]*>|x\{?[0-9A-Fa-f]+\}?|[\s\S])/.exec(src.slice(pos));
          pos += m ? m[0].length : 1;
          node = n && !/[A-Za-z0-9]/.test(n)
            ? { kind: /\s/.test(n) ? 'space' : 'lit', ch: n }
            : { kind: n === 't' ? 'space' : 'atom', ch: n === 't' ? '\t' : undefined };
        } else if (c === '[') {
          var e = classEnd(src, pos);
          if (e < 0) throw fail('There is a "[" with no matching "]". To match a real bracket, write \\[.', pos);
          pos = e;
          node = { kind: 'class' };
        } else if (c === '(') {
          m = /^\((?:\?(?:#[^)]*|<[=!]|<[^>]*>|'[^']*'|[a-z-]*(?=\))|[a-z-]*:|[=!>~]))?/.exec(src.slice(pos));
          pos += m[0].length;
          var inner = level(depth + 1);
          if (src[pos] !== ')') throw fail('There is a "(" with no matching ")". To match a real bracket, write \\(.', start);
          pos++;
          node = { kind: 'group', open: m[0], alts: inner.alts, bars: inner.bars };
        } else if (c === '^' || c === '$' || c === '.') {
          pos++;
          node = { kind: 'atom' };
        } else {
          pos++;
          node = { kind: /\s/.test(c) ? 'space' : 'lit', ch: c };
        }
        var q = quantifierAt(src, pos);
        node.bodyEnd = pos;
        pos += q.length;
        node.q = q;
        node.start = start;
        node.end = pos;
        node.text = src.slice(start, pos);
        alts[alts.length - 1].push(node);
      }
      return { alts: alts, bars: bars };
    }

    return level(0);
  }

  function fail(message, at) {
    var e = new Error(message);
    e.isGrokError = true;
    e.at = at;
    return e;
  }

  function plainGroup(n) {
    return n.kind === 'group' && !n.q && n.alts.length === 1 && /^\((?:\?:|\?<[^=!>][^>]*>|\?'[^']*')?$/.test(n.open);
  }

  /*
   * The pattern as a flat list of steps that must happen one after another.
   * Groups that always take part are opened up, so a break inside one can be
   * pinned to the piece that failed. Plain text next to plain text is joined.
   */
  function steps(src) {
    var tree = parse(src);
    var out = [];
    if (tree.alts.length > 1) {
      return [{ kind: 'group', start: 0, end: src.length, text: '(?:' + src + ')', q: '', bars: tree.bars }];
    }
    (function walk(nodes) {
      nodes.forEach(function (n) {
        if (plainGroup(n)) { walk(n.alts[0]); return; }
        var last = out[out.length - 1];
        var text = (n.kind === 'lit' || n.kind === 'space') && !n.q;
        if (text && last && last.kind === 'lit' && last.end === n.start) {
          last.end = n.end; last.text += n.text; last.value += n.ch; last.nodes.push(n);
          return;
        }
        if (text) {
          out.push({ kind: 'lit', start: n.start, end: n.end, text: n.text, value: n.ch, q: '', nodes: [n] });
        } else {
          // A repeated character, as in "a+", is no longer fixed text.
          out.push(Object.assign({}, n, n.kind === 'lit' ? { kind: 'atom' } : null));
        }
      });
    })(tree.alts[0]);
    return out;
  }

  // Every %{...} token in reading order, wherever it sits.
  function tokens(src) {
    var re = tokenRe('g'), out = [], m;
    while ((m = re.exec(src))) {
      out.push({ index: out.length, start: m.index, end: re.lastIndex, name: m[1], field: m[2] || null, type: m[3] || null });
    }
    return out;
  }

  function tokenText(name, field, type) {
    return '%{' + name + (field ? ':' + field + (type ? ':' + type : '') : '') + '}';
  }

  function escapeText(s) {
    return s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replace(/\t/g, '\\t');
  }

  R.parse = {
    tokenRe: tokenRe, classEnd: classEnd, parse: parse, steps: steps, tokens: tokens,
    tokenText: tokenText, escapeText: escapeText, optional: optional, plainGroup: plainGroup
  };
})(globalThis.Regrok = globalThis.Regrok || {});
