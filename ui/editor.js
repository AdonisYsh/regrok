/*
 * editor.js: the small panel for one field: rename, type, what it matches, drop.
 */
(function (UI) {
  'use strict';

  var el = UI.el, R = globalThis.Regrok, open = null;

  var TYPES = {
    logstash: [['', 'Text'], ['int', 'Whole number'], ['float', 'Decimal number']],
    elasticsearch: [['', 'Text'], ['int', 'Whole number'], ['long', 'Whole number, very large'], ['float', 'Decimal number'], ['double', 'Decimal number, precise'], ['boolean', 'True or false']]
  };

  UI.closeEditor = function () {
    if (!open) return;
    var o = open;
    open = null;
    o.box.remove();
    document.removeEventListener('pointerdown', o.outside, true);
    window.removeEventListener('resize', UI.closeEditor);
  };

  /*
   * at: { pattern, field, value, target, names: [{ name, plain }] }
   * save(newPattern, sentence) applies the change.
   */
  UI.openEditor = function (button, at, save) {
    UI.closeEditor();
    var source = R.edit.fields(at.pattern).filter(function (f) { return f.field === at.field; })[0];
    var box = el('div', { class: 'editor', role: 'dialog', 'aria-label': 'Field ' + at.field });
    var close = function () { UI.closeEditor(); if (button.isConnected) button.focus(); };

    if (!source) {
      UI.add(box, [
        el('p', null, el('strong', null, at.field), ' comes from inside a larger pattern, so it can\'t be changed on its own.'),
        el('div', { class: 'row' }, el('button', { type: 'button', class: 'plain', onclick: close }, 'Close'))
      ]);
    } else box.append(form(source, at, save, close));

    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    });
    document.body.append(box);
    place(box, button);
    var outside = function (e) { if (!box.contains(e.target)) UI.closeEditor(); };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', UI.closeEditor);
    open = { box: box, outside: outside };
    (box.querySelector('input') || box.querySelector('button')).focus();
  };

  function form(source, at, save, close) {
    var name = el('input', { id: 'ed-name', value: at.field, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-describedby': 'ed-problem' });
    var problem = el('p', { id: 'ed-problem', class: 'problem', role: 'alert', hidden: true });
    var type = el('select', { id: 'ed-type' }, TYPES[at.target].map(function (t) { return el('option', { value: t[0] }, t[1]); }));
    if (source.type && !TYPES[at.target].some(function (t) { return t[0] === source.type; })) type.append(el('option', { value: source.type }, source.type + ' (ignored here)'));
    type.value = source.type || '';
    var plain = {};
    at.names.forEach(function (n) { plain[n.name] = n.plain; });
    var match = el('input', { id: 'ed-match', value: source.name || '', list: 'ed-names', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-describedby': 'ed-plain' });
    var what = el('p', { id: 'ed-plain', class: 'quiet' });
    var describe = function () { what.textContent = plain[match.value] ? 'Matches ' + plain[match.value] + '.' : 'There is no pattern with that name.'; };
    match.addEventListener('input', describe);
    if (source.kind === 'token') describe();

    function submit(e) {
      e.preventDefault();
      var to = name.value.trim(), why = R.edit.nameProblem(at.pattern, at.field, to);
      if (!why && source.kind === 'token' && !plain[match.value]) why = 'There is no pattern called ' + match.value + '.';
      if (why) {
        problem.textContent = why;
        problem.hidden = false;
        return;
      }
      var p = at.pattern;
      if (source.kind === 'token') {
        p = R.edit.setPattern(p, at.field, match.value);
        p = R.edit.setType(p, at.field, type.value);
      }
      p = R.edit.rename(p, at.field, to);
      close();
      if (p !== at.pattern) save(p, to === at.field ? 'Changed ' + to + '.' : 'Renamed ' + at.field + ' to ' + to + '.', to);
    }

    return el('form', { onsubmit: submit },
      el('label', { for: 'ed-name' }, 'Name'), name, problem,
      source.kind === 'token' && [
        el('label', { for: 'ed-type' }, 'Keep as'), type,
        el('details', null, el('summary', null, 'What it matches'),
          el('label', { for: 'ed-match', class: 'hidden-text' }, 'Pattern'), match, what,
          el('datalist', { id: 'ed-names' }, at.names.map(function (n) { return el('option', { value: n.name }, n.plain); })))
      ],
      el('div', { class: 'row' },
        el('button', { type: 'submit', class: 'main' }, 'Save'),
        el('button', { type: 'button', class: 'plain', onclick: function () {
          close();
          save(R.edit.drop(at.pattern, at.field), at.field + ' is no longer kept.');
        } }, 'Don\'t keep this field'),
        el('button', { type: 'button', class: 'plain', onclick: close }, 'Cancel')));
  }

  // Under the field, or at the bottom of a narrow screen (see styles.css).
  function place(box, button) {
    if (matchMedia('(max-width: 40rem)').matches) return;
    var r = button.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    var below = r.bottom + 6 + h <= innerHeight || r.top < h;
    box.style.left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - w - 8)) + scrollX + 'px';
    box.style.top = (below ? r.bottom + 6 : r.top - h - 6) + scrollY + 'px';
  }
})(globalThis.UI = globalThis.UI || {});
