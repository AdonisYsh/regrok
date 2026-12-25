// The page's files: everything listed exists, and the offline version is current.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const text = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sw = text('sw.js');
const files = [...sw.matchAll(/'([\w./-]+\.(?:html|js|css|svg|wasm|webmanifest))'/g)].map((m) => m[1]);

// Changes whenever a file the page uses does. npm run version writes it.
const hash = crypto.createHash('sha256');
files.slice().sort().forEach((f) => hash.update(f + '\0').update(fs.readFileSync(path.join(root, f))));
const version = 'regrok-' + JSON.parse(text('package.json')).version + '-' + hash.digest('hex').slice(0, 12);

if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(root, 'sw.js'), sw.replace(/regrok-[\w.-]+(?=';)/, version));
  console.log(version);
} else {
  test('offline files cover everything the page and the worker load', () => {
    const used = [...text('index.html').matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1])
      .concat([...text('worker.js').matchAll(/'((?:engine|vendor)\/[\w.]+)'/g)].map((m) => m[1]));
    assert.deepEqual(used.filter((f) => !files.includes(f)), []);
  });
  test('the offline version matches the files (npm run version)', () => {
    assert.ok(sw.includes("'" + version + "'"), 'run: npm run version');
  });
  test('engine code does not touch the page', () => {
    for (const f of fs.readdirSync(path.join(root, 'engine'))) {
      assert.ok(!/\b(?:document|window|localStorage|fetch)\s*[.(]/.test(text('engine/' + f)), f);
    }
  });
  test('the page never builds HTML from text', () => {
    for (const f of fs.readdirSync(path.join(root, 'ui')).filter((x) => x.endsWith('.js'))) {
      assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(text('ui/' + f)), f);
    }
  });
}
