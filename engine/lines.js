/*
 * lines.js: turns pasted text into log lines.
 *
 * Stack traces spill over several lines, but only the first is a log line.
 * The rest belong to it and are kept out of matching. (In production the
 * shipper joins them before grok sees them.)
 */
(function (R) {
  'use strict';

  var MAX_LINES = 5000;
  var MAX_LENGTH = 20000;
  var CONTINUES = /^(?:\s+(?:at\s|\.{3}\s*\d+\s+more|File "|\^|~)|Caused by: |Suppressed: |Traceback \(most recent call last\)|\s{4,}\S|\t\S)/;

  // { lines: [{ text, extra: [lines that belong to it] }], dropped }
  function split(text) {
    var out = [], trace = false;
    String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).forEach(function (raw, i, all) {
      if (!raw.trim()) { trace = false; return; }
      var last = out[out.length - 1], line = raw.slice(0, MAX_LENGTH);
      if (last && CONTINUES.test(line)) {
        last.extra.push(line);
        trace = trace || /^Traceback/.test(line);
        return;
      }
      // Python ends a traceback with "SomeError: why" at the margin.
      if (last && trace && /^[\w.]+(?:Error|Exception|Exit|Interrupt|Warning)\b/.test(line)) {
        last.extra.push(line);
        trace = false;
        return;
      }
      // Java starts one with "java.io.IOException: why", then the "at" lines.
      if (last && /^(?:[\w$]+\.)+[\w$]*(?:Exception|Error|Throwable)(?::|\s*$)/.test(line) && /^\s+at\s/.test(all[i + 1] || '')) {
        last.extra.push(line);
        return;
      }
      trace = false;
      out.push({ text: line, extra: [] });
    });
    return { lines: out.slice(0, MAX_LINES), dropped: Math.max(0, out.length - MAX_LINES) };
  }

  R.lines = { split: split, MAX_LINES: MAX_LINES };
})(globalThis.Regrok = globalThis.Regrok || {});
