/*
 * engine.js: asks the worker to do things and gives up when it takes too long.
 */
(function (UI) {
  'use strict';

  var LIMIT = { match: 5000, explain: 5000, exports: 8000, names: 5000, checkPatterns: 8000, read: 8000, detect: 10000, fix: 10000 };
  var worker = null, ready = false, waiting = {}, next = 1;

  function start() {
    ready = false;
    worker = new Worker('worker.js');
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.ready) { ready = true; Object.keys(waiting).forEach(arm); return; }
      if (m.failed) { failAll('The engine could not load (' + m.failed + '). Reload the page.'); return; }
      var w = waiting[m.id];
      if (!w) return;
      clearTimeout(w.timer);
      delete waiting[m.id];
      if (m.error) { var err = new Error(m.error); err.expected = m.expected; w.reject(err); } else w.resolve(m.ok);
    };
    worker.onerror = function (e) {
      e.preventDefault();
      failAll('The engine stopped working. Reload the page.');
    };
  }

  function failAll(message) {
    Object.keys(waiting).forEach(function (id) {
      clearTimeout(waiting[id].timer);
      waiting[id].reject(new Error(message));
      delete waiting[id];
    });
  }

  // Loading the engine doesn't count against the time limit.
  function arm(id) {
    var w = waiting[id];
    w.timer = setTimeout(function () {
      worker.terminate();
      delete waiting[id];
      var err = new Error('This pattern takes too long on these lines, so it was stopped. That usually comes from a repeat inside a repeat, such as (a+)+, or from several DATA in a row.');
      err.timeout = true;
      w.reject(err);
      // Whatever else was waiting goes to the new worker.
      var rest = waiting;
      waiting = {};
      start();
      Object.keys(rest).forEach(function (k) { clearTimeout(rest[k].timer); waiting[k] = rest[k]; worker.postMessage(rest[k].message); });
    }, LIMIT[w.message.call]);
  }

  UI.ask = function (call, args) {
    if (!worker) start();
    return new Promise(function (resolve, reject) {
      var id = next++;
      waiting[id] = { resolve: resolve, reject: reject, message: { id: id, call: call, args: args } };
      worker.postMessage(waiting[id].message);
      if (ready) arm(id);
    });
  };
  UI.warmUp = function () { if (!worker) start(); };
})(globalThis.UI = globalThis.UI || {});
