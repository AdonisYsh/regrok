/* node.js: loads the engine in Node, for the tests and the scoring command. */
'use strict';
const fs = require('fs');
const path = require('path');
globalThis.self = globalThis.self || globalThis;

['parse', 'lines', 'grok', 'pick', 'diagnose', 'fix', 'chunks', 'fields', 'template', 'detect', 'explain', 'sort', 'edit', 'dissect', 'export', 'analyze']
  .forEach((f) => { if (fs.existsSync(path.join(__dirname, f + '.js'))) require('./' + f + '.js'); });

module.exports = async function load() {
  const vendor = path.join(__dirname, '..', 'vendor');
  const onig = require(path.join(vendor, 'onig.js'));
  require(path.join(vendor, 'patterns.js'));
  if (!load.ready) {
    const wasm = fs.readFileSync(path.join(vendor, 'onig.wasm'));
    load.ready = onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  }
  await load.ready;
  const R = globalThis.Regrok;
  R.open = (opts) => R.grok.context(Object.assign({ onig, sets: globalThis.GROK_PATTERN_SETS, set: 'ecs-v1' }, opts));
  return R;
};
