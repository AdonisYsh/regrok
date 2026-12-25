// The page in a real browser: npm run test:browser (needs Firefox).
// SHOTS=folder also saves screenshots.
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const firefox = require('./firefox.js');
const serve = require('../../serve.js');

const listen = (handler) => new Promise((r) => {
  const s = http.createServer(handler).listen(0, '127.0.0.1', () => r({ url: 'http://localhost:' + s.address().port + '/', stop: () => new Promise((ok) => { s.close(ok); s.closeAllConnections(); }) }));
});
const files = serve.listeners('request')[0];

const PATTERN = '^%{IP:client} %{WORD:method} %{URIPATH:path} %{INT:took}ms$';
const LINES = '203.0.113.9 GET /a?x=1 12ms\n203.0.113.8 GET /b 7ms\n203.0.113.7 PUT /c?y=2 9ms';
const GOOD = '^%{IP:client} %{WORD:method} %{NOTSPACE:path} %{INT:took}ms$';

let site;
async function page(opts, fn) {
  const b = await firefox.open(opts);
  try {
    await b.go(site.url);
    Object.assign(b, {
      async read(text) {
        await b.run(`void (document.getElementById('input').value = ${JSON.stringify(text)}) || 1`);
        await b.click("document.getElementById('go')");
        await b.until("!document.getElementById('result').hidden", 15000);
      },
      text: () => b.run("document.getElementById('result').innerText"),
      button: (label) => b.click(`[...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && x.getClientRects().length)`),
      openPanel: (id) => b.run(`void (document.getElementById('${id}').open = true) || 1`),
      pattern: () => b.run("document.getElementById('pattern-0').value"),
      set: (id, value) => b.run(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`),
      snap: async (n) => { if (process.env.SHOTS) await b.shot(path.join(process.env.SHOTS, n + '.png'), true); },
      fits: async () => assert.ok(await b.run('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), 'the page scrolls sideways')
    });
    await fn(b);
    assert.deepEqual(b.log.filter((l) => l.startsWith('error')), []);
  } finally { await b.close(); }
}

describe('page', { concurrency: 8 }, () => {
  before(async () => { site = await listen(files); });
  after(() => site.stop());
  const it = (name, opts, fn) => test(name, { timeout: 45000 }, () => page(opts, fn));

  it('logs and a broken pattern: shows the break, fixes it, undoes it', {}, async (b) => {
    await b.read(PATTERN + '\n' + LINES);
    const t = await b.text();
    assert.match(t, /matches 1 of 3 lines/);
    assert.match(t, /URIPATH doesn't accept \/a\?x=1/);
    assert.equal(await b.run("document.querySelectorAll('.main').length > 0 && [...document.querySelectorAll('#result .main')].filter((x) => x.getClientRects().length).length"), 1);
    await b.snap('fix');
    await b.button('Use this fix');
    await b.until("/All 3 lines match/.test(document.getElementById('result').innerText)");
    await b.button('Undo the last change');
    await b.until("/matches 1 of 3|1 of 3 lines match/.test(document.getElementById('result').innerText)");
    assert.equal(await b.pattern(), PATTERN);
  });

  it('logs only: hundreds of lines in two formats, and a line that fits neither', {}, async (b) => {
    const text = Array.from({ length: 700 }, (x, i) => i % 2 ? `2026-03-04 05:06:${String(i % 60).padStart(2, '0')} INFO worker-${i % 7} finished job ${i} in ${i * 3} ms` : `203.0.113.${i % 250} GET /item/${i} 200`).join('\n');
    const start = Date.now();
    await b.read(text);
    assert.ok(Date.now() - start < 6000);
    assert.match(await b.text(), /All 700 lines match/);
    await b.snap('logs');
    const shown = await b.run("document.querySelectorAll('.lines > li').length");
    assert.ok(shown < 700);
    await b.click("[...document.querySelectorAll('button')].find((x) => /^Show more/.test(x.textContent))");
    assert.ok(await b.run("document.querySelectorAll('.lines > li').length") > shown);
    await b.set('pattern-0', '^%{IP:ip} NOPE$');
    await b.until("/350 of 700 lines match/.test(document.getElementById('result').innerText)");
    assert.match(await b.text(), /350 lines don't match/);
    await b.snap('missed');
  });

  it('pattern only: explains it, then tests lines added later', {}, async (b) => {
    await b.read(GOOD);
    assert.match(await b.text(), /What this pattern does[\s\S]*client: [\s\S]*IP/i);
    await b.snap('pattern');
    await b.set('more-lines', LINES);
    await b.button('Test it');
    await b.until("/All 3 lines match/.test(document.getElementById('result').innerText)");
  });

  it('a field can be renamed, given a type and dropped', {}, async (b) => {
    await b.read(GOOD + '\n' + LINES);
    await b.click("document.querySelector('[data-field=took]')");
    await b.until("document.querySelector('.editor')");
    await b.set('ed-name', 'path');
    await b.button('Save');
    assert.match(await b.run("document.getElementById('ed-problem').textContent"), /path/);
    await b.snap('editor');
    await b.set('ed-name', 'duration');
    await b.set('ed-type', 'int');
    await b.button('Save');
    await b.until("document.querySelector('[data-field=duration]')");
    assert.match(await b.pattern(), /%\{INT:duration:int\}/);
    assert.equal(await b.run('document.activeElement.dataset.field'), 'duration');
    await b.click("document.querySelector('[data-field=method]')");
    await b.button("Don't keep this field");
    await b.until("!document.querySelector('[data-field=method]')");
    assert.match(await b.pattern(), /%\{WORD\}/);
  });

  it('works with the keyboard alone', {}, async (b) => {
    assert.equal(await b.run('document.activeElement.id'), 'input');
    await b.type(PATTERN); await b.press('Enter');
    await b.type('203.0.113.9 GET /a?x=1 12ms'); await b.press('Enter');
    await b.type('203.0.113.8 PUT /b 7ms');
    await b.press('Control+Enter');
    await b.until("!document.getElementById('result').hidden");
    const tabTo = async (check) => { for (let i = 0; i < 30; i++) { await b.press('Tab'); if (await b.run(check)) return; } throw new Error('Tab never reached ' + check); };
    await tabTo("document.activeElement.textContent === 'Use this fix'");
    await b.press('Enter');
    await b.until("/Both lines match/.test(document.getElementById('result').innerText)");
    await tabTo("document.activeElement.classList.contains('field')");
    const field = () => b.run("document.activeElement.dataset.field + '=' + document.activeElement.querySelector('.value').textContent");
    assert.equal(await field(), 'client=203.0.113.9');
    await b.press('Right');
    assert.equal(await field(), 'method=GET');
    await b.press('Down');
    assert.equal(await field(), 'method=PUT');
    await b.press('Enter');
    await b.until("document.activeElement.id === 'ed-name'");
    await b.press('Escape');
    assert.equal(await field(), 'method=PUT');
    await b.press('Enter');
    await b.until("document.activeElement.id === 'ed-name'");
    await b.press('Control+a'); await b.type('verb'); await b.press('Enter');
    await b.until("document.querySelector('[data-field=verb]')");
    assert.equal(await b.run('document.activeElement.dataset.field'), 'verb');
  });

  it('typing in the pattern box keeps the cursor and says what is wrong', {}, async (b) => {
    await b.read(GOOD + '\n' + LINES);
    await b.click("document.getElementById('pattern-0')");
    await b.press('End'); await b.press('Left');
    await b.type('(');
    await b.until("!document.getElementById('pattern-0-problem').hidden");
    assert.equal(await b.run('document.activeElement.id'), 'pattern-0');
    await b.type('x)?');
    await b.until("document.getElementById('pattern-0-problem').hidden");
    assert.equal(await b.run('document.activeElement.id'), 'pattern-0');
    await b.type('!');
    assert.equal(await b.pattern(), GOOD.slice(0, -1) + '(x)?!$');
  });

  it('works at phone width', { width: 360, height: 720 }, async (b) => {
    await b.fits(); await b.snap('phone-start');
    await b.read(PATTERN + '\n' + LINES);
    await b.fits(); await b.snap('phone-fix');
    await b.button('Use this fix');
    await b.until("document.querySelector('.field')");
    await b.click("document.querySelector('[data-field=path]')");
    await b.until("document.querySelector('.editor')");
    const box = await b.run("(() => { const r = document.querySelector('.editor').getBoundingClientRect(); return { left: r.left, width: r.width, gap: innerHeight - r.bottom }; })()");
    assert.deepEqual(box, { left: 0, width: 360, gap: 0 });
    if (process.env.SHOTS) await b.shot(path.join(process.env.SHOTS, 'phone-editor.png'));
    await b.press('Escape');
    for (const id of ['p-export', 'p-explain', 'p-settings']) await b.openPanel(id);
    await b.until("document.querySelector('#p-export .config').textContent");
    await b.fits(); await b.snap('phone-panels');
  });

  it('a pattern that never finishes is stopped, and the page still works', {}, async (b) => {
    const text = Array.from({ length: 300 }, () => 'a'.repeat(40) + '!').join('\n');
    await b.read(GOOD + '\n' + text);
    await b.set('pattern-0', '^(?<x>(a+)+)$');
    await b.until("/takes too long/.test(document.getElementById('pattern-0-problem').textContent)", 9000);
    await b.set('pattern-0', '^(?<x>a+)!$');
    await b.until("/All 300 lines match/.test(document.getElementById('result').innerText)");
  });

  it('a pasted pattern that never finishes is stopped too', {}, async (b) => {
    const text = Array.from({ length: 300 }, () => 'a'.repeat(40) + '!').join('\n');
    await b.run(`void (document.getElementById('input').value = ${JSON.stringify('^(?<x>(a+)+)$\n' + text)}) || 1`);
    await b.button('Read it');
    await b.until("/takes too long/.test(document.getElementById('paste-problem').textContent)", 12000);
    await b.read(GOOD + '\n' + LINES);
    assert.match(await b.text(), /All 3 lines match/);
  });

  it('logs and patterns are shown as text, never run as HTML', {}, async (b) => {
    const bad = '<img src=x onerror="document.title=\'owned\'"><script>document.title="owned"</script>';
    await b.read('^%{WORD:a} %{GREEDYDATA:b}$\nhello ' + bad + '\nbye ' + bad);
    for (const id of ['p-export', 'p-explain', 'p-settings']) await b.openPanel(id);
    await b.wait(300);
    assert.equal(await b.run('document.title'), 'regrok');
    assert.equal(await b.run("document.querySelectorAll('main img, main script').length"), 0);
    assert.ok((await b.text()).includes(bad));
  });

  it('a paste read the wrong way is corrected in one click', {}, async (b) => {
    await b.read(GOOD + '\n' + LINES);
    await b.button("It's all log lines");
    await b.until("/Read as 4 log lines/.test(document.getElementById('result').innerText)");
  });

  it('settings: own patterns are used, a broken one is refused, a paste is never stored', {}, async (b) => {
    await b.read('^%{JOBID:job} done$\nJB-12 done\nJB-13 done');
    await b.openPanel('p-settings');
    await b.until("document.getElementById('set-custom')");
    await b.set('set-custom', 'JOBID JB-[0-9');
    await b.until("!document.getElementById('pattern-0-problem').hidden");
    await b.set('set-custom', 'JOBID JB-[0-9]+');
    await b.until("/Both lines match/.test(document.getElementById('result').innerText)");
    await b.openPanel('p-export');
    await b.until("/JOBID/.test(document.querySelector('#p-export .config').textContent)");
    await b.snap('export');
    const stored = await b.run('JSON.stringify(localStorage)');
    assert.ok(/JOBID/.test(stored) && !/done|JB-12|0-9\\*"/.test(stored), stored);
  });

  it('dark mode', { dark: true }, async (b) => {
    await b.read(PATTERN + '\n' + LINES);
    await b.snap('dark');
    assert.notEqual(await b.run('getComputedStyle(document.body).backgroundColor'), 'rgb(255, 255, 255)');
  });

  test('works offline after one visit', { timeout: 45000 }, async () => {
    const own = await listen(files);
    const b = await firefox.open();
    try {
      await b.go(own.url);
      await b.until("navigator.serviceWorker.ready.then((r) => !!r.active && !!navigator.serviceWorker.controller)");
      await own.stop();
      await b.go(own.url);
      await b.run(`void (document.getElementById('input').value = ${JSON.stringify(GOOD + '\n' + LINES)}) || 1`);
      await b.click("document.getElementById('go')");
      await b.until("/All 3 lines match/.test(document.getElementById('result').innerText)");
    } finally { await b.close(); }
  });

  test('the browser stops the page from sending anything to another site', { timeout: 30000 }, async () => {
    let asked = 0;
    const other = await listen((req, res) => { asked++; res.setHeader('Access-Control-Allow-Origin', '*'); res.end('x'); });
    // Not page(): that fails on any message in the console, and this must give one.
    const b = await firefox.open();
    try {
      await b.go(site.url);
      await b.run(`void fetch(${JSON.stringify(other.url)}).then(() => { window.sent = 'yes'; }, () => { window.sent = 'no'; }) || 1`);
      await b.until('window.sent');
      assert.equal(await b.run('window.sent'), 'no');
      assert.equal(asked, 0);
    } finally { await b.close(); await other.stop(); }
  });
});
