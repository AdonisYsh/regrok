/*
 * lines.js: draws log lines with their fields. Each field is a button; its name
 * sits under it. One field per screenful is in the tab order and the arrow keys
 * move between fields, so a long log doesn't become hundreds of tab stops.
 */
(function (UI) {
  'use strict';

  var el = UI.el, PAGE = 100, NAMED = 3;

  // Fields inside other fields can't be drawn; they are named with their parent.
  function outer(captures) {
    var out = [], end = 0;
    captures.forEach(function (c) {
      if (c.start >= end && c.end > c.start) { out.push({ c: c, inside: [] }); end = c.end; } else if (out.length && c.end <= end && c.end > c.start) out[out.length - 1].inside.push(c.field);
    });
    return out;
  }

  // open(field, value, button) is called when a field is chosen.
  UI.logLine = function (line, result, names, open) {
    var row = el('div', { class: 'log' + (names ? ' named' : '') }), at = 0;
    outer(result.captures).forEach(function (f) {
      var c = f.c;
      if (c.start > at) row.append(el('span', { class: 'between' }, line.text.slice(at, c.start)));
      var label = c.field + (f.inside.length ? ' (with ' + f.inside.join(', ') + ')' : '');
      row.append(el('button', {
        type: 'button', class: 'field', tabindex: '-1', 'data-field': c.field, title: label,
        'aria-label': label + ': ' + c.raw, onclick: function () { open(c.field, c.raw, this); }
      }, el('span', { class: 'value' }, c.raw), names && el('span', { class: 'name' }, label)));
      at = c.end;
    });
    if (at < line.text.length) row.append(el('span', { class: 'between' }, line.text.slice(at)));
    return el('li', null, row, extra(line));
  };

  function extra(line) {
    if (!line.extra.length) return null;
    return el('details', { class: 'extra' },
      el('summary', null, UI.count(line.extra.length, 'more line') + ' of the same entry'),
      el('pre', null, line.extra.join('\n')));
  }
  UI.extraLines = extra;

  // items: [{ line, result }]. Long lists are drawn a page at a time.
  UI.logList = function (items, label, allNames, open) {
    var list = el('ol', { class: 'lines', 'aria-label': label }), shown = 0;
    var more = el('button', { type: 'button', class: 'plain', onclick: function () { page(); } });
    function page() {
      items.slice(shown, shown + PAGE).forEach(function (x, i) {
        list.append(UI.logLine(x.line, x.result, allNames || shown + i < NAMED, open));
      });
      shown = Math.min(items.length, shown + PAGE);
      more.hidden = shown >= items.length;
      more.textContent = 'Show more (' + (items.length - shown).toLocaleString('en') + ' left)';
    }
    page();
    var first = list.querySelector('.field');
    if (first) first.tabIndex = 0;
    list.addEventListener('keydown', keys);
    list.addEventListener('focusin', function (e) {
      if (!e.target.classList.contains('field')) return;
      list.querySelectorAll('.field[tabindex="0"]').forEach(function (f) { f.tabIndex = -1; });
      e.target.tabIndex = 0;
    });
    return el('div', null, list, more);
  };

  function keys(e) {
    var f = e.target;
    if (!f.classList.contains('field') || e.altKey || e.ctrlKey || e.metaKey) return;
    var row = f.closest('.log'), all = Array.from(row.querySelectorAll('.field')), i = all.indexOf(f), to = null;
    if (e.key === 'ArrowRight') to = all[i + 1];
    else if (e.key === 'ArrowLeft') to = all[i - 1];
    else if (e.key === 'Home') to = all[0];
    else if (e.key === 'End') to = all[all.length - 1];
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var li = f.closest('li'), next = e.key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      var there = next ? Array.from(next.querySelectorAll('.field')) : [];
      to = there.filter(function (x) { return x.dataset.field === f.dataset.field; })[0] || there[Math.min(i, there.length - 1)];
    } else return;
    e.preventDefault();
    if (to) to.focus();
  }

  // A line that doesn't match, with the place where the pattern stops.
  UI.missedLine = function (line, stop) {
    var row = el('div', { class: 'log' });
    if (stop) {
      var got = line.text.indexOf(stop.got, stop.from), start = got < 0 || !stop.got ? stop.from : got;
      row.append(el('span', { class: 'ok' }, line.text.slice(0, start)));
      row.append(el('mark', null, stop.got ? line.text.slice(start, start + stop.got.length) : ' '));
      row.append(line.text.slice(start + (stop.got ? stop.got.length : 0)));
    } else row.append(line.text);
    return el('li', null, row, stop && el('p', { class: 'why' }, UI.stopText(stop)), extra(line));
  };

  UI.stopText = function (stop) {
    var piece = stop.literal ? (/^ +$/.test(stop.piece) ? (stop.piece.length === 1 ? 'a space' : stop.piece.length + ' spaces') : ['the text ', el('code', null, stop.piece)]) : el('code', null, stop.piece);
    if (stop.atEnd) return ['The line ends here, but the pattern still expects ', piece, '.'];
    return ['The pattern expects ', piece, ' here', stop.got ? [' and the log has ', el('code', null, stop.got)] : '', '.'];
  };
})(globalThis.UI = globalThis.UI || {});
