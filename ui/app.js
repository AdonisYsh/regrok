/*
 * app.js: the first screen, the result, and what happens when something changes.
 */
(function (UI) {
  'use strict';

  var el = UI.el, $ = function (id) { return document.getElementById(id); };
  var result = $('result'), input = $('input');

  var opts = Object.assign({ target: 'logstash', set: 'ecs-v1', custom: '' }, UI.store.get('opts', {}));
  var now = null;       // { text, kind, sure, lines, dropped, patterns, match, fix, explain, error }
  var past = [];        // earlier patterns, for Undo
  var allNames = false;
  var turn = 0;         // answers to an older question are dropped
  var namesFor = {};    // pattern names by custom patterns and set

  var EXAMPLE = [
    '^%{IP:client_ip} - %{USER:user} \\[%{HTTPDATE:timestamp}\\] "%{WORD:method} %{URIPATH:path}" %{INT:status:int}$',
    '203.0.113.9 - ann [04/Mar/2026:05:06:07 +0000] "GET /search?q=boots" 200',
    '203.0.113.9 - ann [04/Mar/2026:05:06:09 +0000] "GET /cart" 200',
    '198.51.100.23 - bob [04/Mar/2026:05:07:30 +0000] "POST /cart?item=88" 302'
  ].join('\n');

  // ---- reading a paste -------------------------------------------------------

  function read(text, as) {
    var mine = ++turn;
    problem('');
    busy(true);
    return UI.ask('read', { opts: opts, text: text, as: as }).then(function (r) {
      if (mine !== turn) return;
      busy(false);
      if (r.kind === 'empty') { problem('There is nothing to read yet. Paste some log lines or a pattern.'); return; }
      now = Object.assign(r, { text: text });
      now.patterns = r.match ? r.match.patterns : r.explain.map(function (x) { return x.pattern; });
      opts.custom = r.custom; // for this visit only: pasted text is never stored
      past = [];
      $('paste').hidden = true;
      $('again').hidden = false;
      result.hidden = false;
      draw();
      window.scrollTo(0, 0);
      var h = result.querySelector('h2');
      if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    }, function (e) {
      if (mine !== turn) return;
      busy(false);
      back();
      problem(e.message);
    });
  }

  function busy(on) {
    $('go').disabled = on;
    $('go').textContent = on ? 'Reading…' : 'Read it';
    if (on) UI.say('Reading');
  }
  function problem(text) {
    $('paste-problem').textContent = text;
    $('paste-problem').hidden = !text;
  }
  function back() {
    UI.closeEditor();
    turn++;
    result.hidden = true;
    result.replaceChildren();
    $('paste').hidden = false;
    $('again').hidden = true;
    input.focus();
  }

  // A setting is stored only once it works, or it could block every later paste.
  function setOpts(change) {
    var before = Object.assign({}, opts);
    Object.assign(opts, change);
    run(now.patterns).then(function () {
      UI.store.set('opts', Object.assign(UI.store.get('opts', {}), change));
      UI.say('Done.');
    }, function (e) {
      Object.assign(opts, before);
      failed(0, e.message);
    });
  }

  // ---- changing patterns -----------------------------------------------------

  function texts() { return now.lines.map(function (l) { return l.text; }); }

  // Runs the patterns again and redraws. Rejects when a pattern is not valid.
  // remember: keep the patterns in use now, for Undo.
  function run(patterns, remember) {
    var mine = ++turn, before = now.patterns;
    if (!now.lines.length) {
      return UI.ask('explain', { opts: opts, patterns: patterns }).then(function (x) {
        if (mine !== turn) return;
        if (remember) past.push(before);
        now.patterns = patterns;
        now.explain = x;
        draw();
      });
    }
    return UI.ask('match', { opts: opts, patterns: patterns, lines: texts() }).then(function (m) {
      if (mine !== turn) return;
      if (remember) past.push(before);
      now.patterns = patterns;
      now.match = m;
      now.fix = null;
      now.error = null;
      draw();
    });
  }

  function change(patterns, sentence, focusField) {
    run(patterns, true).then(function () {
      UI.say(sentence + (now.match ? ' ' + now.match.matched + ' of ' + now.match.total + ' lines match.' : ''));
      var f = focusField && Array.from(result.querySelectorAll('.field')).filter(function (x) { return x.dataset.field === focusField; })[0];
      if (f) f.focus();
    }, function (e) { failed(0, e.message); });
  }

  function replace(i, p) { return now.patterns.map(function (x, k) { return k === i ? p : x; }); }

  // Typing in the pattern box: keep the box, its cursor and any open panels.
  function typed(i, text) {
    if (text === now.patterns[i]) return;
    run(replace(i, text), true).catch(function (e) { failed(i, e.message); });
  }

  function failed(i, message) {
    var p = $('pattern-' + i + '-problem');
    if (!p) { UI.say(message); return; }
    p.textContent = message;
    p.hidden = false;
  }

  // ---- drawing ---------------------------------------------------------------

  function draw() {
    UI.closeEditor();
    var open = Array.from(result.querySelectorAll('details.panel[open]')).map(function (d) { return d.id; });
    var a = document.activeElement, held = a && result.contains(a) && a.id ? { id: a.id, at: a.selectionStart, value: a.value } : null;

    var parts = [sorted()];
    if (now.kind === 'pattern') parts.push(explained());
    else if (fixing()) parts.push(repair(), UI.lazy('See all the lines', function (b) { UI.add(b, [logs(), missed()]); }, 'p-lines'));
    else parts.push(repair(), logs(), missed());
    if (now.patterns.length) parts.push(UI.patternPanel(now.patterns, now.match ? now.match.warnings : [], typed));
    if (now.kind !== 'pattern' && now.patterns.length) {
      parts.push(UI.lazy('Use it in Logstash or Elasticsearch', function (b) {
        UI.exportPanel(b, opts.target, function (o) {
          return UI.ask('exports', { opts: opts, lines: texts(), job: { patterns: now.patterns, set: opts.set, custom: opts.custom, ecs: o.ecs } });
        });
      }, 'p-export'));
      parts.push(UI.lazy('What each piece means', function (b) {
        UI.ask('explain', { opts: opts, patterns: now.patterns }).then(function (x) { UI.explainPanel(b, x); });
      }, 'p-explain'));
    }
    parts.push(UI.lazy('Settings and your own patterns', function (b) { UI.settingsPanel(b, opts, setOpts); }, 'p-settings'));

    result.replaceChildren();
    UI.add(result, parts);
    open.forEach(function (id) { if ($(id)) $(id).open = true; });
    if (held && $(held.id)) restore(held, open);
  }

  // Panels fill when their toggle event fires, so wait for that before focusing.
  function restore(held) {
    var put = function () {
      var x = $(held.id);
      if (!x || x === document.activeElement) return;
      x.focus({ preventScroll: true });
      if (held.at !== null && held.at !== undefined && x.setSelectionRange && x.value === held.value) x.setSelectionRange(held.at, held.at);
    };
    put();
    setTimeout(put, 50);
  }

  // How the paste was read, with one click to correct it.
  function sorted() {
    var bits = [];
    if (now.kind !== 'logs') bits.push(UI.count(now.patterns.length, 'pattern'));
    if (now.lines.length) bits.push(UI.count(now.lines.length, 'log line'));
    var other = now.kind === 'logs' ? ['It\'s a pattern', 'pattern'] : ['It\'s all log lines', 'logs'];
    return el('div', { class: 'sorted' + (now.sure ? '' : ' unsure') },
      el('p', null, (now.sure ? 'Read as ' : 'Not sure about this one. Read as ') + bits.join(' and ') + '.'),
      now.dropped ? el('p', { class: 'warn' }, 'Only the first ' + now.lines.length.toLocaleString('en') + ' lines are used. ' + UI.count(now.dropped, 'line was', 'lines were') + ' left out.') : null,
      (now.kind !== 'logs' || !now.sure) && el('button', { type: 'button', class: 'plain', onclick: function () { read(now.text, other[1]); } }, other[0]),
      past.length > 0 && el('button', { type: 'button', class: 'plain', id: 'undo', onclick: undo }, 'Undo the last change'));
  }

  function undo() {
    var p = past.pop();
    run(p).then(function () { UI.say('Undone.'); var u = $('undo'); if (u) u.focus(); });
  }

  function explained() {
    var box = el('section', { 'aria-labelledby': 'x-title' }, el('h2', { id: 'x-title' }, 'What this pattern does'));
    UI.explainPanel(box, now.explain);
    var more = el('textarea', { id: 'more-lines', class: 'log-input', rows: '4', spellcheck: 'false' });
    UI.add(box, [
      el('label', { for: 'more-lines' }, 'Add log lines to test it'), more,
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'main', onclick: function () {
        if (!more.value.trim()) { more.focus(); return; }
        input.value = now.patterns.join('\n') + '\n' + more.value;
        read(input.value);
      } }, 'Test it'))
    ]);
    return box;
  }

  // While a fix is on offer it is the one thing to look at.
  function fixing() { var f = now.fix; return f && f.broken && f.fixes.length > 0 && f.before < f.total; }

  function repair() {
    var f = now.fix, box = [];
    if (now.error) box.push(el('p', { class: 'problem' }, now.error));
    if (f && f.broken) box.push(UI.fixPanel(now.patterns[f.p], f, function (p, sentence) { change(replace(f.p, p), sentence); }));
    return box;
  }

  function logs() {
    var m = now.match;
    if (m.json) {
      return el('section', null, el('h2', null, 'These lines are JSON'),
        el('p', null, 'They already have named fields, so they don\'t need a grok pattern. Use the json filter in Logstash, or the json processor in Elasticsearch.'));
    }
    if (!m.matched) {
      return now.fix && now.fix.broken ? null : el('section', null, el('h2', null, now.patterns.length ? 'No line matches the pattern' : 'No format found in these lines'));
    }
    var by = now.patterns.map(function () { return []; });
    m.results.forEach(function (r, i) { if (r) by[r.p].push({ line: now.lines[i], result: r }); });
    var used = by.filter(function (g) { return g.length; }).length;
    var all = el('input', { type: 'checkbox', id: 'all-names', checked: allNames, onchange: function () { allNames = all.checked; draw(); } });
    return el('section', { 'aria-labelledby': 'logs-title' },
      el('h2', { id: 'logs-title' }, m.matched === m.total ? (m.total === 1 ? 'The line matches' : m.total === 2 ? 'Both lines match' : 'All ' + m.total.toLocaleString('en') + ' lines match') : m.matched.toLocaleString('en') + ' of ' + UI.count(m.total, 'line') + ' match'),
      el('p', { class: 'quiet' }, 'Choose a field to rename it, change its type or leave it out.'),
      by.map(function (items, i) {
        if (!items.length) return null;
        return [
          used > 1 && el('h3', null, 'Pattern ' + (i + 1) + ', ' + UI.count(items.length, 'line')),
          guesses(i),
          UI.logList(items, 'Lines that match' + (used > 1 ? ' pattern ' + (i + 1) : ''), allNames, function (field, value, button) { edit(i, field, value, button); })
        ];
      }),
      m.matched > 3 && el('div', { class: 'row' }, all, el('label', { for: 'all-names' }, 'Show names on every line')));
  }

  function guesses(i) {
    var g = ((now.match.guesses || [])[i] || []);
    if (!g.length) return null;
    return el('p', { class: 'warn' }, 'Nothing says what ' + g.join(', ') + (g.length > 1 ? ' are' : ' is') + ', so ' + (g.length > 1 ? 'those names are' : 'that name is') + ' only a placeholder.');
  }

  function edit(i, field, value, button) {
    var key = opts.set + '\n' + opts.custom;
    (namesFor[key] = namesFor[key] || UI.ask('names', { opts: opts })).then(function (names) {
      if (!button.isConnected) return;
      UI.openEditor(button, { pattern: now.patterns[i], field: field, value: value, target: opts.target, names: names }, function (p, sentence, to) {
        change(replace(i, p), sentence, to);
      });
    }, function (e) { delete namesFor[key]; UI.say(e.message); });
  }

  function missed() {
    var m = now.match, lines = [];
    m.results.forEach(function (r, i) { if (!r) lines.push(i); });
    if (!lines.length || m.json || (m.total === 1 && now.fix && now.fix.line !== undefined)) return null; // the fix shows it
    var list = el('ol', { class: 'lines' }), shown = 0;
    var more = el('button', { type: 'button', class: 'plain', onclick: page });
    function page() {
      lines.slice(shown, shown + 50).forEach(function (i) { list.append(UI.missedLine(now.lines[i], m.stops[i])); });
      shown = Math.min(lines.length, shown + 50);
      more.hidden = shown >= lines.length;
      more.textContent = 'Show more (' + (lines.length - shown).toLocaleString('en') + ' left)';
    }
    page();
    var find = el('button', { type: 'button', class: 'plain', onclick: function () {
      find.disabled = true;
      find.textContent = 'Looking for a fix…';
      var mine = turn;
      UI.ask('fix', { opts: opts, patterns: now.patterns, lines: texts() }).then(function (f) {
        if (mine !== turn) return;
        now.fix = f;
        draw();
        var h = $('fix-title');
        if (h) { h.scrollIntoView({ block: 'start' }); h.focus({ preventScroll: true }); }
      }, function (e) { find.disabled = false; find.textContent = 'Find a fix'; UI.say(e.message); });
    } }, 'Find a fix');
    return el('section', { 'aria-labelledby': 'missed-title' },
      el('h2', { id: 'missed-title' }, UI.count(lines.length, 'line doesn\'t match', 'lines don\'t match')),
      list, more, now.patterns.length > 0 && !now.fix ? el('div', { class: 'row' }, find) : null);
  }

  // ---- start -----------------------------------------------------------------

  $('paste').addEventListener('submit', function (e) { e.preventDefault(); read(input.value); });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); read(input.value); }
  });
  $('example').addEventListener('click', function () { input.value = EXAMPLE; read(EXAMPLE); });
  $('again').addEventListener('click', back);
  input.focus();
  UI.warmUp();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* works without it, only not offline */ });
  }
})(globalThis.UI = globalThis.UI || {});
