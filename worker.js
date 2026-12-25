/*
 * worker.js: runs the engine away from the page. A pattern that never finishes
 * can only be stopped by ending the whole thread, which ui/engine.js does.
 */
'use strict';

importScripts(
  'vendor/onig.js', 'vendor/patterns.js',
  'engine/parse.js', 'engine/lines.js', 'engine/grok.js', 'engine/pick.js', 'engine/diagnose.js', 'engine/edit.js', 'engine/fix.js',
  'engine/chunks.js', 'engine/fields.js', 'engine/template.js', 'engine/detect.js', 'engine/explain.js', 'engine/sort.js',
  'engine/dissect.js', 'engine/export.js', 'engine/analyze.js'
);

var R = self.Regrok;
var sets = self.GROK_PATTERN_SETS;

var ready = fetch('vendor/onig.wasm')
  .then(function (r) {
    if (!r.ok) throw new Error('vendor/onig.wasm: ' + r.status);
    return r.arrayBuffer();
  })
  .then(function (buf) { return self.onig.loadWASM(buf); });

ready.then(function () { self.postMessage({ ready: true }); }, function (e) { self.postMessage({ failed: e.message }); });

function open(opts) { return R.grok.context(Object.assign({ onig: self.onig, sets: sets }, opts)); }

// a: the arguments the page sent. a.opts is { set, custom, target }.
var calls = {
  read: function (a) { return R.analyze.read(open, a.opts, a.text, a.as); },
  match: function (a, ctx) { return R.analyze.match(ctx, a.patterns, a.lines); },
  detect: function (a, ctx) { return R.analyze.detect(ctx, a.lines); },
  fix: function (a, ctx) { return R.analyze.fix(ctx, a.patterns, a.lines, a.which); },
  explain: function (a, ctx) { return R.analyze.explain(ctx, a.patterns); },
  exports: function (a, ctx) { return R.analyze.exports(ctx, a.job, a.lines, sets); },
  names: function (a, ctx) {
    return Object.keys(ctx.custom).concat(Object.keys(ctx.defs)).sort().map(function (n) { return { name: n, plain: R.explain.named(ctx, n) }; });
  }
};

self.onmessage = function (e) {
  var m = e.data;
  ready.then(function () {
    var ctx = m.call === 'read' ? null : open(m.args.opts);
    try {
      self.postMessage({ id: m.id, ok: calls[m.call](m.args, ctx) });
    } finally {
      if (ctx) R.grok.dispose(ctx);
    }
  }).catch(function (err) {
    self.postMessage({ id: m.id, error: err.message, expected: !!err.isGrokError });
  });
};
