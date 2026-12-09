const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { projectRoot } = require('./gas-runtime.cjs');
const { pdfAssetRoot } = require('./fixtures.cjs');

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
};

async function startBrowserServer({ rpc, beforeRpc }) {
  const root = path.join(projectRoot, 'web');
  const server = http.createServer(async (req, res) => {
    const route = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'POST' && route.pathname === '/__gas') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { action, payload, token } = JSON.parse(Buffer.concat(chunks).toString());
        if (beforeRpc && await beforeRpc(action, payload, token) === false) {
          res.writeHead(503).end('Simulated disconnection');
          return;
        }
        res.writeHead(200, { 'content-type': mime['.json'] }).end(JSON.stringify(rpc(action, payload, token)));
        return;
      }
      const file = route.pathname === '/' ? '/index.html' : route.pathname;
      const target = path.resolve(root, '.' + file);
      if (!target.startsWith(root + path.sep) || req.method !== 'GET') {
        res.writeHead(404).end();
        return;
      }
      const data = await fs.readFile(target);
      res.writeHead(200, { 'content-type': mime[path.extname(target)] || 'application/octet-stream' }).end(data);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.message);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

async function attachGasBridge(context) {
  await context.addInitScript(() => {
    window.ExpoTransport = async (action, payload, token) => {
      const response = await fetch('/__gas', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, payload, token }),
      });
      if (!response.ok) throw new Error('網路連線異常，請確認網路後重試。');
      return response.json();
    };
  });
  await context.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@*/**', async (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.replace(/^\/npm\/pdfjs-dist@[^/]+\//, '');
    const folder = pdfAssetRoot();
    const target = path.resolve(folder, file);
    if (!target.startsWith(folder + path.sep)) return route.abort();
    try {
      return route.fulfill({
        status: 200,
        body: await fs.readFile(target),
        headers: { 'access-control-allow-origin': '*', 'content-type': mime[path.extname(target)] || 'application/octet-stream' },
      });
    } catch {
      return route.abort();
    }
  });
}

module.exports = { startBrowserServer, attachGasBridge };
