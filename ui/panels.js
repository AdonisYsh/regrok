/*
 * panels.js: the parts under the log lines: the pattern itself, what each piece
 * means, export, and settings. All but the pattern stay closed until asked for.
 */
(function (UI) {
  'use strict';

  var el = UI.el;

  // Loads its content the first time it is opened.
  UI.lazy = function (summary, fill, id) {
    var body = el('div', { class: 'body' }), filled = false;
    var d = el('details', { class: 'panel', id: id }, el('summary', null, summary), body);
    d.addEventListener('toggle', function () {
      if (!d.open || filled) return;
      filled = true;
      fill(body);
    });
    return d;
  };

  // change(index, text) is called when the person edits a pattern by hand.
  UI.patternPanel = function (patterns, warnings, change) {
    return el('section', { 'aria-labelledby': 'pattern-title' },
      el('h2', { id: 'pattern-title' }, patterns.length > 1 ? 'The patterns, in order' : 'The pattern'),
      patterns.map(function (p, i) {
        var id = 'pattern-' + i, timer;
        var box = el('textarea', { id: id, class: 'pattern', rows: '1', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', value: p });
        var fit = function () { box.style.height = 'auto'; box.style.height = box.scrollHeight + 2 + 'px'; };
        box.addEventListener('input', function () {
          fit();
          clearTimeout(timer);
          timer = setTimeout(function () { change(i, box.value.replace(/[\r\n]+/g, '')); }, 500);
        });
        requestAnimationFrame(fit);
        return el('div', { class: 'one-pattern' },
          el('label', { for: id, class: patterns.length > 1 ? '' : 'hidden-text' }, 'Pattern ' + (i + 1)), box,
          (warnings[i] || []).map(function (w) { return el('p', { class: 'warn' }, w); }),
          el('p', { id: id + '-problem', class: 'problem', role: 'alert', hidden: true }),
          UI.copyButton('Copy', function () { return box.value; }));
      }));
  };

  UI.explainList = function (pieces) {
    return el('ul', { class: 'pieces' }, pieces.map(function (p) {
      return el('li', { class: p.problem ? 'bad' : '' }, el('code', null, p.text.length > 80 ? p.text.slice(0, 80) + '…' : p.text === ' ' ? '␣' : p.text), ' ',
        el('span', null, p.field ? [el('strong', null, p.field), ': '] : '', p.say),
        p.inside && UI.explainList(p.inside));
    }));
  };

  UI.explainPanel = function (body, explained) {
    explained.forEach(function (x, i) {
      if (explained.length > 1) body.append(el('h3', null, 'Pattern ' + (i + 1)));
      body.append(x.error ? el('p', { class: 'problem' }, x.error) : UI.explainList(x.pieces));
    });
  };

  // load({ ecs }) gives the texts from engine/analyze.js, exports().
  UI.exportPanel = function (body, target, load) {
    var kind = el('select', { id: 'ex-kind' }), ecs = el('input', { type: 'checkbox', id: 'ex-ecs' });
    var out = el('pre', { class: 'config', tabindex: '0', 'aria-label': 'Export' }), note = el('p', { class: 'quiet' });
    var texts = {}, FILES = { logstash: 'regrok.conf', elasticsearch: 'pipeline.json', 'dissect-logstash': 'regrok-dissect.conf', 'dissect-elasticsearch': 'pipeline-dissect.json', tests: 'test-cases.json', failed: 'not-matched.log' };
    var NOTES = {
      logstash: 'Put this in the filter part of your Logstash config.',
      elasticsearch: 'Send this with PUT _ingest/pipeline/your-name.',
      'dissect-logstash': 'Dissect is faster than grok because it only looks for fixed separators. It reads the same fields from these lines.',
      'dissect-elasticsearch': 'Dissect is faster than grok because it only looks for fixed separators. It reads the same fields from these lines.',
      tests: 'Every line with the fields it should give.', failed: 'The lines no pattern matches.'
    };
    function show() {
      out.textContent = texts[kind.value] || '';
      note.textContent = NOTES[kind.value];
      ecs.disabled = !/logstash|elasticsearch/.test(kind.value);
    }
    function refresh() {
      load({ ecs: ecs.checked }).then(function (x) {
        texts = { logstash: x.logstash, elasticsearch: x.elasticsearch, tests: x.tests };
        if (x.dissect) { texts['dissect-logstash'] = x.dissect.logstash; texts['dissect-elasticsearch'] = x.dissect.elasticsearch; }
        if (x.failed) texts.failed = x.failed;
        var was = kind.value || target;
        kind.replaceChildren.apply(kind, [['logstash', 'Logstash filter'], ['elasticsearch', 'Elasticsearch ingest pipeline'], ['dissect-logstash', 'Logstash filter, using Dissect'], ['dissect-elasticsearch', 'Elasticsearch pipeline, using Dissect'], ['tests', 'Test cases'], ['failed', 'Lines that don\'t match']]
          .filter(function (o) { return texts[o[0]]; }).map(function (o) { return el('option', { value: o[0] }, o[1]); }));
        kind.value = texts[was] ? was : 'logstash';
        show();
      }, function (e) { out.textContent = e.message; });
    }
    kind.addEventListener('change', show);
    ecs.addEventListener('change', refresh);
    UI.add(body, [
      el('div', { class: 'row' }, el('label', { for: 'ex-kind' }, 'Export as'), kind),
      el('div', { class: 'row' }, ecs, el('label', { for: 'ex-ecs' }, 'Use Elastic\'s standard field names (ECS), such as source.ip')),
      out, note,
      el('div', { class: 'row' }, UI.copyButton('Copy', function () { return out.textContent; }),
        el('button', { type: 'button', class: 'plain', onclick: function () { UI.download(FILES[kind.value], out.textContent); } }, 'Download'))
    ]);
    refresh();
  };

  // opts: { target, set, custom }. change(newOpts) runs everything again.
  UI.settingsPanel = function (body, opts, change) {
    var pick = function (id, label, key, list) {
      var s = el('select', { id: id, onchange: function () { var o = {}; o[key] = s.value; change(o); } }, list.map(function (x) { return el('option', { value: x[0] }, x[1]); }));
      s.value = opts[key];
      return el('div', { class: 'row' }, el('label', { for: id }, label), s);
    };
    var custom = el('textarea', { id: 'set-custom', class: 'pattern', rows: '3', spellcheck: 'false', value: opts.custom, 'aria-describedby': 'set-custom-help', onchange: function () { change({ custom: custom.value }); } });
    UI.add(body, [
      pick('set-target', 'The pattern is for', 'target', [['logstash', 'Logstash'], ['elasticsearch', 'Elasticsearch']]),
      pick('set-set', 'Field names in Elastic\'s ready-made patterns', 'set', [['ecs-v1', 'Current (ECS)'], ['legacy', 'Old style']]),
      el('label', { for: 'set-custom' }, 'Your own patterns'), custom,
      el('p', { id: 'set-custom-help', class: 'quiet' }, 'One on each line: a name, a space, then the regex. For example: ORDERID ORD-[0-9]{6}')
    ]);
  };
})(globalThis.UI = globalThis.UI || {});
