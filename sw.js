/*
 * sw.js: keeps a copy of every file, so regrok opens without a connection.
 *
 * VERSION must change on every release, or people keep the old files.
 * test/files.test.js fails when a file changed and VERSION did not.
 */
'use strict';

var VERSION = 'regrok-2.0.0-bfdebe7ba812';
var FILES = [
  './', 'index.html', 'manifest.webmanifest', 'icon.svg', 'worker.js',
  'ui/styles.css', 'ui/dom.js', 'ui/engine.js', 'ui/lines.js', 'ui/editor.js', 'ui/fix.js', 'ui/panels.js', 'ui/app.js',
  'engine/parse.js', 'engine/lines.js', 'engine/grok.js', 'engine/pick.js', 'engine/diagnose.js', 'engine/edit.js', 'engine/fix.js',
  'engine/chunks.js', 'engine/fields.js', 'engine/template.js', 'engine/detect.js', 'engine/explain.js', 'engine/sort.js',
  'engine/dissect.js', 'engine/export.js', 'engine/analyze.js',
  'vendor/onig.js', 'vendor/onig.wasm', 'vendor/patterns.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    // Past the browser's own cache, so a release is never a mix of old and new.
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('regrok-') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(function (c) {
    return c.match(e.request, { ignoreSearch: true }).then(function (hit) { return hit || fetch(e.request); });
  }));
});
