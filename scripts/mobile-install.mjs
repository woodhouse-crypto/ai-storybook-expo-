import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';

const gas = new URL('../dist/gas/',import.meta.url);
const out = new URL('../dist/mobile/',import.meta.url);
await mkdir(out,{recursive:true});
const read = name => readFile(new URL(name,gas),'utf8');
const [index,styles,bundle,web] = await Promise.all(['Index.html','Styles.html','Bundle.html','Web.gs'].map(read));
const marker = '__EXPO_INSTANCE_MARKER__';
const html = index.replace('<?!= include_("Styles") ?>',() => styles)
  .replace('<?!= include_("Bundle") ?>',() => bundle)
  .replace('<?!= JSON.stringify(instance) ?>',JSON.stringify(marker));
if (html.includes('<?')) throw new Error('Unresolved Apps Script HTML template expression');
const zipped = gzipSync(html,{level:9}).toString('base64').match(/.{1,1024}/g).map(line => '    ' + JSON.stringify(line)).join(',\n');
const backend = (await readdir(gas)).filter(name => name.endsWith('.gs') && name !== 'Web.gs').sort();
const source = `// AI 數位素養繪本成果展。此檔案為單檔部署版，由原始碼建置。
${(await Promise.all(backend.map(read))).join('\n\n')}
${web.slice(web.indexOf('function onOpen()'))}
function doGet() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  const instance = spreadsheetId ? Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, spreadsheetId
  )).slice(0, 24) : 'unconfigured';
  const embedded = [
${zipped}
  ].join('');
  const archive = Utilities.newBlob(Utilities.base64Decode(embedded), 'application/gzip', 'expo.html.gz');
  const content = Utilities.ungzip(archive).getDataAsString('UTF-8')
    .replace('${marker}', instance);
  return HtmlService.createHtmlOutput(content)
    .setTitle('AI 數位素養繪本成果展')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
`;
const copyPage = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>繪本成果展｜單檔安裝</title>
<style>
:root{font-family:system-ui,sans-serif;color:#254136;background:#f8f4e8}
body{margin:0}main{max-width:36rem;margin:6vh auto;padding:1.5rem}
h1{font-size:1.8rem;line-height:1.25}p,li{line-height:1.65}
button{font:inherit;font-weight:700;color:white;background:#204e3a;border:0;border-radius:.75rem;padding:.8rem 1.15rem;min-height:48px}
button:disabled{opacity:.6}textarea{box-sizing:border-box;width:100%;font:16px monospace}
</style>
</head>
<body>
<main>
<p>AI 數位素養繪本成果展</p>
<h1>複製 Apps Script 單檔程式</h1>
<p>回到先前開啟的 Apps Script 編輯器，將新專案中預設的「程式碼.gs」內容全部選取並貼上，再點「儲存」。</p>
<button type="button" disabled id="copy">複製整份程式</button>
<p id="status" role="status" aria-live="polite">正在準備程式…</p>
<textarea id="source" rows="8" readonly hidden aria-label="單檔 Apps Script 程式"></textarea>
</main>
<script>
const button = document.querySelector('#copy');
const status = document.querySelector('#status');
const field = document.querySelector('#source');
fetch('/install/Code.gs').then(response => {
  if (!response.ok) throw new Error('下載失敗');
  return response.text();
}).then(source => {
  if (!source.startsWith('// AI 數位素養繪本成果展') || !source.includes('function doGet()')) {
    throw new Error('檔案不完整');
  }
  field.value = source;
  button.disabled = false;
  status.textContent = '已準備完成。';
}).catch(() => { status.textContent = '無法載入程式，請重新整理這一頁。'; });
button.onclick = async () => {
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent = '已複製，可以回 Apps Script 貼上。';
  } catch (_) {
    field.hidden = false;
    field.focus();
    field.select();
    field.setSelectionRange(0,field.value.length);
    if (document.execCommand('copy')) status.textContent = '已複製，可以回 Apps Script 貼上。';
    else status.textContent = '請長按下方程式碼，點「全選」再點「複製」。';
  }
};
</script>
</body>
</html>`;
await Promise.all([
  writeFile(new URL('Code.gs',out),source),
  writeFile(new URL('index.html',out),copyPage)
]);
console.log('Built dist/mobile/Code.gs (' + Buffer.byteLength(source).toLocaleString('en-US') + ' bytes)');
