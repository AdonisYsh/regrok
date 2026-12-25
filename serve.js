// serve.js: serves the page on this computer only. npm start, then open the address.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json'
};
const root = __dirname;

const server = http.createServer((req, res) => {
  let name;
  try { name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch (e) { res.writeHead(400).end(); return; }
  if (name === '/') name = '/index.html';
  const file = path.join(root, name);
  const type = TYPES[path.extname(file)];
  // Only the kinds of file the page uses, only from this folder, no dotfiles.
  if (!type || !file.startsWith(root + path.sep) || name.split('/').some((p) => p.startsWith('.'))) { res.writeHead(404).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 8000;
  server.listen(port, '127.0.0.1', () => console.log('regrok is at http://localhost:' + port));
}
module.exports = server;
