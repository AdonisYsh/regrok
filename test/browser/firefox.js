// firefox.js: drives a headless Firefox over WebDriver BiDi, with nothing to install.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open({ width = 1200, height = 850, dark = false } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'regrok-ff-'));
  fs.writeFileSync(path.join(profile, 'user.js'), [
    ['datareporting.policy.dataSubmissionEnabled', false], ['app.update.enabled', false], ['browser.shell.checkDefaultBrowser', false],
    ['layout.css.prefers-color-scheme.content-override', dark ? 0 : 1], ['network.captive-portal-service.enabled', false], ['network.connectivity-service.enabled', false],
    ['network.proxy.type', 0]
  ].map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
  // Its own home and runtime folders, and no proxy: otherwise it can wait on the desktop's.
  const env = { ...process.env, HOME: profile, XDG_RUNTIME_DIR: path.join(profile, 'run'), GSETTINGS_BACKEND: 'memory', DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
  fs.mkdirSync(env.XDG_RUNTIME_DIR, { mode: 0o700 });
  Object.keys(env).filter((k) => /proxy|^DISPLAY$|^WAYLAND_DISPLAY$/i.test(k)).forEach((k) => delete env[k]);
  const proc = spawn(process.env.FIREFOX || 'firefox', ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env });
  const url = await new Promise((resolve, reject) => {
    let text = '';
    const t = setTimeout(() => reject(new Error('Firefox did not start:\n' + text)), 40000);
    proc.stderr.on('data', (d) => {
      text += d;
      const m = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(text);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('Firefox closed:\n' + text)); });
  });
  const ws = new WebSocket(url + '/session');
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no connection to Firefox')); });
  let id = 0;
  const waiting = new Map(), log = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'log.entryAdded') log.push(m.params.level + ': ' + m.params.text);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.type === 'error') w.no(new Error(m.error + ': ' + m.message)); else w.ok(m.result);
  };
  const send = (method, params = {}) => new Promise((ok, no) => {
    const mine = ++id, t = setTimeout(() => { waiting.delete(mine); no(new Error('no answer to ' + method)); }, 15000);
    waiting.set(mine, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
    ws.send(JSON.stringify({ id: mine, method, params }));
  });
  await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });
  // The first window never gets the focus, and keys don't press buttons without it.
  const context = (await send('browsingContext.create', { type: 'window' })).context;
  const size = (w, h) => send('browsingContext.setViewport', { context, viewport: { width: w, height: h } });
  await send('browsingContext.activate', { context });
  await size(width, height);

  // Runs an expression in the page and returns plain JSON.
  async function run(expression) {
    const r = await send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})))()`, target: { context }, awaitPromise: true });
    if (r.type === 'exception') throw new Error('in the page: ' + r.exceptionDetails.text);
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
  }
  async function until(expression, ms = 5000) {
    const end = Date.now() + ms;
    for (;;) {
      const v = await run(expression);
      if (v) return v;
      if (Date.now() > end) throw new Error('waited too long for ' + expression + '\n' + log.join('\n') + '\nThe page shows: ' + (await run('document.body.innerText')).slice(0, 900));
      await wait(40);
    }
  }
  const KEYS = { Tab: '\uE004', Enter: '\uE007', Escape: '\uE00C', Left: '\uE012', Up: '\uE013', Right: '\uE014', Down: '\uE015', Home: '\uE011', End: '\uE010', Shift: '\uE008', Control: '\uE009', Space: ' ' };
  // press('Tab'), press('Control+Enter'), type('text'): real key events.
  const press = (combo) => {
    const keys = combo.split('+').map((k) => KEYS[k] || k);
    return send('input.performActions', { context, actions: [{ type: 'key', id: 'kb', actions: [...keys.map((value) => ({ type: 'keyDown', value })), { type: 'pause', duration: 20 }, ...keys.reverse().map((value) => ({ type: 'keyUp', value }))] }] });
  };
  const type = (text) => send('input.performActions', { context, actions: [{ type: 'key', id: 'kb', actions: [...text].flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }]) }] });
  async function click(expression) {
    const p = await run(`(() => { const e = ${expression}; e.scrollIntoView({ block: 'center' }); const r = e.getClientRects()[0]; return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    await send('input.performActions', { context, actions: [{ type: 'pointer', id: 'm', actions: [{ type: 'pointerMove', x: p.x, y: p.y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  }
  async function shot(file, full) {
    const r = await send('browsingContext.captureScreenshot', { context, origin: full ? 'document' : 'viewport' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
  async function close() {
    ws.close();
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await gone;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return { go: (u) => send('browsingContext.navigate', { context, url: u, wait: 'complete' }), run, until, press, type, click, shot, size, close, log, wait };
}
module.exports = { open };
