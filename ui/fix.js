/*
 * fix.js: shows where a pattern breaks and the best repair for it.
 */
(function (UI) {
  'use strict';

  var el = UI.el;

  // The new pattern with the changed part marked. Both texts are short.
  UI.diff = function (a, b) {
    var i = 0, j = 0;
    while (i < a.length && a[i] === b[i]) i++;
    while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    // Grow to whole names, so URIPATH to URIPATHPARAM shows both in full.
    while (i > 0 && /\w/.test(b[i - 1] || '') && /\w/.test(b[i] || a[i] || '')) i--;
    while (j > 0 && /\w/.test(b[b.length - j] || '') && /\w/.test(b[b.length - j - 1] || a[a.length - j - 1] || '')) j--;
    var gone = a.slice(i, a.length - j), came = b.slice(i, b.length - j);
    return el('pre', { class: 'pattern' }, b.slice(0, i),
      gone && el('del', null, gone), came && el('ins', null, came), b.slice(b.length - j));
  };

  function sentence(edits) {
    return edits.length === 1 ? el('p', { class: 'lead' }, UI.prose(edits[0]))
      : [el('p', { class: 'lead' }, 'It needs ' + edits.length + ' changes.'), el('ol', null, edits.map(function (e) { return el('li', null, UI.prose(e)); }))];
  }

  /*
   * fix: what engine/fix.js returned, with line and stop. pattern: the one it is for.
   * use(newPattern, sentence) puts a repair in place.
   */
  UI.fixPanel = function (pattern, fix, use) {
    var box = el('section', { class: 'fix', 'aria-labelledby': 'fix-title' });
    var best = fix.fixes[0], typeOnly = best && best.kinds.join() === 'type' && fix.before === fix.total;
    var title = typeOnly ? 'The pattern matches, but a type will be ignored'
      : fix.total === 1 ? 'The pattern doesn\'t match the line'
      : 'The pattern matches ' + (fix.before === 0 ? 'none' : fix.before.toLocaleString('en')) + ' of ' + UI.count(fix.total, 'line');
    box.append(el('h2', { id: 'fix-title', tabindex: '-1' }, title));
    if (fix.line !== undefined && fix.stop) {
      box.append(el('p', null, 'It stops here:'), el('ol', { class: 'lines' }, UI.missedLine({ text: fix.line, extra: [] }, fix.stop)));
    }
    if (!best) {
      box.append(el('p', { class: 'lead' }, 'No good fix found.'),
        el('p', null, fix.weak ? 'Only a pattern that accepts anything would match, and that would hide the problem. ' : '',
          'You can edit the pattern below, or check that it belongs to these lines.'));
      return box;
    }
    UI.add(box, [
      sentence(best.edits),
      UI.diff(pattern, best.pattern),
      !typeOnly && el('p', null, 'With this change it matches ', el('strong', null, best.after.toLocaleString('en') + ' of ' + UI.count(fix.total, 'line')), ', up from ' + fix.before.toLocaleString('en') + '.'),
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'main', onclick: function () { use(best.pattern, 'The fix is in place.'); } }, 'Use this fix'))
    ]);
    var others = fix.fixes.slice(1, 4);
    if (others.length) {
      box.append(el('details', null, el('summary', null, 'Other ways to fix it'),
        el('ul', { class: 'others' }, others.map(function (f) {
          return el('li', null, el('p', null, f.edits.map(function (e) { return [UI.prose(e), ' ']; }), 'Matches ' + f.after.toLocaleString('en') + ' of ' + fix.total.toLocaleString('en') + '.'),
            UI.diff(pattern, f.pattern),
            el('button', { type: 'button', class: 'plain', onclick: function () { use(f.pattern, 'The fix is in place.'); } }, 'Use this one'));
        }))));
    }
    return box;
  };
})(globalThis.UI = globalThis.UI || {});
