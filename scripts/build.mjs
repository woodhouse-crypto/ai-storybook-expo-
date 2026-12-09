import {readFile,writeFile,mkdir,cp,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../',import.meta.url));
const read = name => readFile(root + name,'utf8');
const output = root + 'dist/';
const assets = ['style.css','pdf.css','teacher.css'];
const modules = ['pdf.js','teacher.js','app.js'];
const directoryNames = ['gas','pages'];
await Promise.all(directoryNames.map(name => mkdir(output + name,{recursive:true})));
const [document,hero,...sources] = await Promise.all([
  read('web/index.html'),readFile(root + 'web/assets/hero.webp'),
  ...[...assets,...modules].map(name => read('web/' + name))
]);
const styles = sources.slice(0,assets.length).join('\n')
  .replace('assets/hero.webp','data:image/webp;base64,' + hero.toString('base64'));
const scripts = sources.slice(assets.length).join('\n;\n');
if (/<\/script/i.test(scripts) || /<\/style/i.test(styles)) {
  throw new Error('Inline assets contain a closing HTML tag.');
}
const template = document
  .replace(/<!-- EXPO_STYLES -->[\s\S]*?<!-- EXPO_STYLES_END -->/,'<?!= include_("Styles") ?>')
  .replace(/<!-- EXPO_SCRIPTS -->[\s\S]*?<!-- EXPO_SCRIPTS_END -->/,'<script>window.EXPO_INSTANCE = <?!= JSON.stringify(instance) ?>;</script>\n  <?!= include_("Bundle") ?>');
const gasSources = (await readdir(root + 'apps-script')).filter(name => name.endsWith('.gs') || name === 'appsscript.json');
const launchUrl = process.env.EXPO_WEB_APP_URL?.trim();
if (launchUrl && !/^https:\/\/script\.google\.com\/(?:a\/macros\/[a-z\d.-]+\/|macros\/)s\/[a-z\d_-]+\/exec$/i.test(launchUrl)) {
  throw new Error('EXPO_WEB_APP_URL 須為 script.google.com 提供的正式 /exec 網址。');
}
const launcher = `<!doctype html>
<html lang="zh-Hant-TW">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>AI 數位素養繪本成果展</title>
<style>body{background:#f8f4e9;color:#25392d;font:1.05rem/1.6 system-ui;margin:0}main{max-width:42rem;margin:12vh auto;padding:1.6rem}a{display:inline-block;color:white;background:#1d4939;border-radius:.5rem;padding:.65rem 1rem;text-decoration:none}h1{line-height:1.25}</style>
<main><p>新北高中｜媒體識讀與資訊策展</p><h1>AI 數位素養繪本成果展</h1>
<p>用故事傳遞知識，讓創意被看見。</p>
${launchUrl ? `<p><a href="${launchUrl}">開啟成果展</a></p>` : '<p>正式活動入口尚未設定。</p>'}
</main></html>`;
await Promise.all([
  ...gasSources.map(name => cp(root + 'apps-script/' + name,output + 'gas/' + name)),
  writeFile(output + 'gas/Index.html',template),
  writeFile(output + 'gas/Styles.html','<style>\n' + styles + '\n</style>\n'),
  writeFile(output + 'gas/Bundle.html','<script>\n' + scripts + '\n</script>\n'),
  writeFile(output + 'pages/index.html',launcher)
]);
console.log('Built dist/gas and dist/pages');
