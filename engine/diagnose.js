/*
 * diagnose.js: finds where a pattern stops matching a line, from both ends.
 *
 * Forwards: the longest start of the pattern that matches, anywhere in the
 * line unless the pattern is anchored. Backwards: the longest end of the
 * pattern that matches after that point. The break is between the two.
 */
(function (R) {
  'use strict';

  function text(steps, from, to) {
    var s = '';
    for (var i = from; i < to; i++) s += steps[i].text;
    return s;
  }

  // Inline flags such as (?i) apply to everything after them.
  function flags(steps, upto) {
    return steps.slice(0, upto).filter(function (s) { return s.kind === 'group' && /^\(\?[a-z-]+$/.test(s.open || ''); })
      .map(function (s) { return s.text; }).join('');
  }

  function regexOf(ctx, piece) { return R.grok.expand(ctx, piece).regex; }

  // Returns null when the whole pattern matches the line.
  function diagnose(ctx, pattern, line, known) {
    var steps = known || R.parse.steps(pattern);
    var n = steps.length;

    function prefix(k) { return R.grok.search(ctx, regexOf(ctx, text(steps, 0, k)), line, 0); }

    if (prefix(n)) return null;
    // A longer start can only match where the shorter one does, so halve the range.
    var lo = 0, hi = n, at = { start: 0, end: 0 };
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1, m = prefix(mid);
      if (m) { lo = mid; at = m; } else hi = mid;
    }
    var fail = lo;

    function suffix(j) {
      return R.grok.search(ctx, flags(steps, j) + '(?:' + regexOf(ctx, text(steps, j, n)) + ')', line, at.end);
    }
    var resume = n, resumeAt = line.length;
    lo = fail; hi = n;
    // Not halved: the shorter end can match while a longer one does not, and
    // the ends are few and cheap.
    for (var j = n - 1; j >= fail; j--) {
      var s = suffix(j);
      if (!s) break;
      resume = j; resumeAt = s.start;
    }

    var step = steps[fail], blame = fail;
    // "%{INT}ms" on "12.5ms" fails at the text "ms", but only because INT took
    // "12" and left ".5". Blame the token when it stopped in the middle of a word.
    var prev = steps[fail - 1];
    if (step.kind === 'lit' && prev && prev.kind === 'tok' && at.end > 0 && at.end < line.length &&
        /\S/.test(line[at.end]) && resume === fail && resumeAt > at.end) {
      blame = fail - 1;
    }
    var took = blame < fail && (blame === 0 ? { end: at.start } : prefix(blame));
    return {
      steps: steps, fail: fail, blame: blame,
      token: steps[blame].kind === 'tok' ? steps[blame] : null,
      piece: steps[blame],
      matchStart: at.start, matchEnd: at.end,
      from: took ? took.end : at.end,
      resume: resume, resumeAt: resumeAt
    };
  }

  // Plain words for a break: { where, got } such as "%{IP:ip}" and "notanip".
  function describe(d, line) {
    var got = line.slice(d.from).replace(/^\s+/, '');
    var word = /^\S{1,40}/.exec(got);
    var p = d.piece, next = d.steps[d.steps.indexOf(p) + 1], cut = -1;
    word = word ? word[0] : '';
    // The text after a token isn't part of what it had to accept: in
    // "%{URIPATH}\"" the quote belongs to the pattern, not to the path.
    if (p.kind === 'tok' && next && next.kind === 'lit' && /^\S/.test(next.value || '')) cut = word.indexOf(next.value[0], 1);
    return {
      piece: p.kind === 'lit' ? p.value : p.text,
      literal: p.kind === 'lit',
      got: cut > 0 ? word.slice(0, cut) : word,
      atEnd: d.from >= line.length
    };
  }

  R.diagnose = { diagnose: diagnose, describe: describe };
})(globalThis.Regrok = globalThis.Regrok || {});
