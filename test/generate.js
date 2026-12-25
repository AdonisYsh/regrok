// Makes log lines from test/cases/formats*.txt. Same seed, same lines.
'use strict';
const fs = require('fs');
const path = require('path');

function maker(seed) {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = (a, b) => a + Math.floor(rnd() * (b - a + 1)), of = (list) => list[n(0, list.length - 1)];
  const chars = (set, len) => Array.from({ length: len }, () => of([...set])).join(''), hex = (len) => chars('0123456789abcdef', len);
  const p = (v, w = 2) => String(v).padStart(w, '0');
  const WORDS = 'cache request worker timeout index retry user session queue closed opened failed while reading from remote disk table lease renewed job finished started (ok) 42 /var/tmp host:'.split(' ');
  const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '), DAY = 'Mon Tue Wed Thu Fri Sat Sun'.split(' ');
  const d = () => ({ y: n(2024, 2026), m: n(1, 12), d: n(1, 28), t: p(n(0, 23)) + ':' + p(n(0, 59)) + ':' + p(n(0, 59)) });
  const iso = (x) => x.y + '-' + p(x.m) + '-' + p(x.d), at = (f) => () => f(d());
  const level = () => of(['INFO', 'WARN', 'ERROR', 'DEBUG']);
  const k = {
    ip: () => of(['192.0.2.', '198.51.100.', '203.0.113.', '10.0.4.']) + n(1, 254), ip6: () => '2001:db8:' + hex(4) + '::' + n(1, 99), port: () => String(n(1024, 65000)), proto: () => of(['6', '17']),
    int: () => String(n(0, of([9, 99, 9999, 999999]))), dec: () => n(0, 20) + '.' + p(n(0, 999), 3), pid: () => String(n(100, 99999)), status: () => String(of([200, 201, 204, 301, 304, 400, 404, 500, 502])),
    digits6: () => chars('0123456789', 6), digits7: () => n(1, 9) + chars('0123456789', 6), digits12: () => n(1, 9) + chars('0123456789', 11), hex8: () => hex(8), hex10: () => hex(9) + 'F', hex16: () => hex(16), hex32: () => hex(32),
    uuid: () => [8, 4, 4, 4, 12].map(hex).join('-'), mac: () => Array.from({ length: 6 }, () => hex(2)).join(':'), pad5level: () => level().padEnd(5), pad6: () => String(n(1, 99999)).padStart(6), pad7: () => String(n(1, 99999)).padStart(7),
    method: () => of(['GET', 'POST', 'PUT', 'DELETE']), path: () => of(['/', '/api/v1/items/' + n(1, 999), '/a/b.html?q=' + n(1, 99) + '&x=%20y', '/img/logo.png']), host: () => of(['api', 'www', 'db-1', 'shop']) + '.example.' + of(['com', 'org']),
    url: () => 'https://' + k.host() + k.path(), name: () => of(['web', 'auth', 'billing', 'edge', 'node']) + of(['-', '_', '']) + n(1, 40), user: () => of(['ann', 'bob', 'carol.d', '-']), email: () => of(['ann', 'bob', 'x.y']) + '@example.org', file: () => '/usr/bin/' + of(['cat', 'python3', 'sshd']),
    agent: () => of(['curl/8.5.0', 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/140.0', 'kube-probe/1.31', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)']), iisagent: () => of(['Mozilla/5.0+(Windows+NT+10.0;+Win64;+x64)', 'curl/8.5.0']),
    words: () => Array.from({ length: n(2, 6) }, () => of(WORDS)).join(' '), lower: () => of(['info', 'warning', 'error', 'debug']), level, nglevel: () => of(['error', 'warn', 'crit']), mylevel: () => of(['Note', 'Warning', 'ERROR']), upper5: () => of(['NETWORK', 'COMMAND', 'STORAGE']), railslvl: () => of(['I', 'D', 'W', 'E']),
    pri: () => String(n(0, 191)), verdict: () => of(['ACCEPT', 'REJECT']), stream: () => of(['stdout', 'stderr']), tcpudp: () => of(['TCP', 'UDP']), jclass: () => of(['org.example.', 'com.acme.core.']) + of(['Broker', 'Server$Worker', 'LogCleaner']), eximid: () => chars('abcXYZ019', 6) + '-' + chars('abcXYZ019', 6) + '-' + chars('abcXYZ019', 2),
    epoch: () => String(n(1700000000, 1790000000)), epochms: () => n(1700000000, 1790000000) + '.' + p(n(0, 999), 3), time: at((x) => x.t), isodate: at(iso), isospace: at((x) => iso(x) + ' ' + x.t + '.' + p(n(0, 999), 3)), isocomma: at((x) => iso(x) + ' ' + x.t + ',' + p(n(0, 999), 3)),
    isoz: at((x) => iso(x) + 'T' + x.t + '.' + chars('0123456789', 6) + 'Z'), isosp: at((x) => iso(x) + ' ' + x.t), timems: at((x) => x.t + '.' + p(n(0, 999), 3)), reddate: at((x) => p(x.d) + ' ' + MON[x.m - 1] + ' ' + x.y + ' ' + x.t + '.' + p(n(0, 999), 3)), phpdate: at((x) => p(x.d) + '-' + MON[x.m - 1] + '-' + x.y + ' ' + x.t), apdate: at((x) => of(DAY) + ' ' + MON[x.m - 1] + ' ' + p(x.d) + ' ' + x.t + '.' + chars('0123456789', 6) + ' ' + x.y),
    isosec: at((x) => iso(x) + 'T' + x.t + 'Z'), isonano: at((x) => iso(x) + 'T' + x.t + '.' + chars('0123456789', 9) + 'Z'), isomicro: at((x) => iso(x) + 'T' + x.t + '.' + chars('0123456789', 6)), isooffset: at((x) => iso(x) + 'T' + x.t + '.123+0200'), pyoffset: at((x) => iso(x) + ' ' + x.t + ' +0000'),
    ngdate: at((x) => iso(x).replace(/-/g, '/') + ' ' + x.t), httpdate: at((x) => p(x.d) + '/' + MON[x.m - 1] + '/' + x.y + ':' + x.t + ' +0000'), hapdate: at((x) => p(x.d) + '/' + MON[x.m - 1] + '/' + x.y + ':' + x.t + '.' + p(n(0, 999), 3)), sysdate: at((x) => MON[x.m - 1] + ' ' + String(x.d).padStart(2) + ' ' + x.t),
    klogdate: at((x) => p(x.m) + p(x.d) + ' ' + x.t + '.' + chars('0123456789', 6)), suridate: at((x) => p(x.m) + '/' + p(x.d) + '/' + x.y + '-' + x.t + '.' + chars('0123456789', 6)), binddate: at((x) => p(x.d) + '-' + MON[x.m - 1] + '-' + x.y + ' ' + x.t + '.' + p(n(0, 999), 3)), ctime: at((x) => of(DAY) + ' ' + MON[x.m - 1] + ' ' + String(x.d).padStart(2) + ' ' + x.t + ' ' + x.y),
    yymmdd: at((x) => String(x.y).slice(2) + p(x.m) + p(x.d)), hhmmss: at((x) => x.t.replace(/:/g, ''))
  };
  // { text, fields: [{ name, value }] }. {eni-|hex16|:interface} is one value made of fixed text and a kind.
  k.line = (template) => {
    const fields = [];
    const text = template.replace(/\{(?:([^{}|]*)\|)?([a-z]+\d*[a-z]*)(?:\|([^{}|:]*))?(?::(\w+))?\}/g, (all, pre, kind, post, name) => { const v = (pre || '') + k[kind]() + (post || ''); if (name) fields.push({ name, value: v.trim() }); return v; });
    return { text, fields };
  };
  k.n = n; k.of = of;
  return k;
}

function formats(file = 'formats.txt') {
  return fs.readFileSync(path.join(__dirname, 'cases', file), 'utf8').split('\n').filter((l) => l.startsWith('== ')).map((l) => ({ id: l.slice(3, l.indexOf(':')), template: l.slice(l.indexOf(':') + 2) }));
}
// Every format with `count` lines each.
function logs(count, seed = 1, file) {
  return formats(file).map((f, i) => { const k = maker(seed * 1000 + i); return { id: f.id, lines: Array.from({ length: count }, () => k.line(f.template)) }; });
}
module.exports = { maker, formats, logs };
