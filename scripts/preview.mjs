import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {createScenario} = require('../tests/scenario.cjs');
const {pdfAssetRoot} = require('../tests/fixtures.cjs');
const scenario = createScenario();
scenario.enroll();
scenario.submitWorks();
scenario.call('setSettings',{phase:2},scenario.teacher);
const code = scenario.classroom[0].members[0].code;
const web = fileURLToPath(new URL('../web/',import.meta.url));
const install = new URL('../dist/mobile/',import.meta.url);
let vendor;
try { vendor = pdfAssetRoot(); } catch { /* Use the pinned CDN if PDF.js is not installed. */ }
const mime = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
  '.webp':'image/webp','.wasm':'application/wasm','.json':'application/json'
};
const browserConfig = {
  studentCode:code,
  ...(vendor ? {pdfBase:'/__vendor/pdfjs/'} : {})
};
const config = `window.EXPO_PREVIEW = ${JSON.stringify(browserConfig)};
if (window.EXPO_PREVIEW.pdfBase) {
  window.BookPdfRuntime = {
    module: import(window.EXPO_PREVIEW.pdfBase + 'legacy/build/pdf.min.mjs'),
    workerSrc: location.origin + window.EXPO_PREVIEW.pdfBase + 'legacy/build/pdf.worker.min.mjs'
  };
}
window.ExpoTransport = async (action,payload,token) => {
  const response = await fetch('/__preview_rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,payload,token})});
  if (!response.ok) throw new Error('預覽連線異常。');
  return response.json();
};`;
const allowed = new Set(['bootstrap','login','me','getReview','saveReview','pdfRead','pdfCover']);
const server = http.createServer(async (request,response) => {
  const url = new URL(request.url,'http://localhost');
  try {
    const installFile = {'/install':'index.html','/install/':'index.html','/install/Code.gs':'Code.gs'}[url.pathname];
    if (request.method === 'GET' && installFile) {
      const bytes = await readFile(new URL(installFile,install));
      response.writeHead(200,{'content-type':installFile === 'Code.gs' ? 'text/plain; charset=utf-8' : mime['.html'],
        'cache-control':'no-store'}).end(bytes);
      return;
    }
    if (request.method === 'GET' && url.pathname === '/__preview_config.js') {
      response.writeHead(200,{'content-type':mime['.js'],'cache-control':'no-store'}).end(config);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/__preview_rpc') {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 65536) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const {action,payload,token} = JSON.parse(Buffer.concat(chunks).toString());
      const result = !allowed.has(action) || (action === 'login' && (payload.kind !== 'student' || payload.code !== code)) ?
        {ok:false,error:{code:'PREVIEW',message:'個人代碼無效，或此功能需要正式環境。'}} :
        scenario.rpc(action,payload,token);
      response.writeHead(200,{'content-type':mime['.json'],'cache-control':'no-store'}).end(JSON.stringify(result));
      return;
    }
    const vendorRequest = url.pathname.startsWith('/__vendor/pdfjs/');
    const base = vendorRequest ? vendor : web;
    const relative = vendorRequest ? url.pathname.slice('/__vendor/pdfjs/'.length) : url.pathname.slice(1) || 'index.html';
    const target = base && path.resolve(base,relative);
    if (request.method !== 'GET' || !target || !target.startsWith(path.resolve(base) + path.sep)) {
      response.writeHead(404).end(); return;
    }
    let bytes = await readFile(target);
    if (!vendorRequest && relative === 'index.html') {
      bytes = String(bytes).replace('</head>','<script src="/__preview_config.js"></script></head>');
    }
    response.writeHead(200,{'content-type':mime[path.extname(target)] || 'application/octet-stream'}).end(bytes);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});
server.listen(Number(process.env.PORT || 3000),'0.0.0.0',() => {
  console.log('Exhibition preview at port ' + server.address().port);
});
