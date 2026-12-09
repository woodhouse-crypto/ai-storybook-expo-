const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {createHash} = require('node:crypto');
const {gunzipSync} = require('node:zlib');
const {runInNewContext} = require('node:vm');
const {test} = require('node:test');

test('mobile Apps Script contains the complete UI and expands it without template files', () => {
  const read = name => readFileSync(join(__dirname,'../dist',name),'utf8');
  const context = {
    PropertiesService:{getScriptProperties:() => ({getProperty:() => 'test-spreadsheet'})},
    Utilities:{
      DigestAlgorithm:{SHA_256:'sha256'},
      computeDigest:(algorithm,value) => createHash(algorithm).update(value).digest(),
      base64EncodeWebSafe:bytes => bytes.toString('base64url'),
      base64Decode:value => Buffer.from(value,'base64'),
      newBlob:bytes => bytes,
      ungzip:bytes => ({getDataAsString:encoding => gunzipSync(bytes).toString(encoding)}),
    },
    HtmlService:{
      createHtmlOutput:content => ({
        content,
        setTitle(title) {this.title = title; return this;},
        addMetaTag(name,value) {this.meta = [name,value]; return this;},
      }),
    },
  };
  const result = runInNewContext(read('mobile/Code.gs') + '\n' +
    '({output:doGet(),rpc:typeof rpc,setup:typeof initializeDatabase_,menu:typeof onOpen})',context);
  assert.equal(result.rpc,'function');
  assert.equal(result.setup,'function');
  assert.equal(result.menu,'function');
  const instance = createHash('sha256').update('test-spreadsheet').digest('base64url').slice(0,24);
  const expected = read('gas/Index.html')
    .replace('<?!= include_("Styles") ?>',() => read('gas/Styles.html'))
    .replace('<?!= include_("Bundle") ?>',() => read('gas/Bundle.html'))
    .replace('<?!= JSON.stringify(instance) ?>',JSON.stringify(instance));
  assert.equal(result.output.content,expected);
  assert.equal(result.output.title,'AI 數位素養繪本成果展');
  assert.equal(result.output.meta[0],'viewport');
});
