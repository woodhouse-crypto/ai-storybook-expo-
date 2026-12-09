function doGet() {
  const template = HtmlService.createTemplateFromFile('Index');
  template.instance = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')
    ? Utilities.base64EncodeWebSafe(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')
    )).slice(0, 24)
    : 'unconfigured';
  return template.evaluate()
    .setTitle('AI 數位素養繪本成果展')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

function onOpen() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) return;
  spreadsheet.addMenu('繪本成果展', [{name:'初始化資料庫', functionName:'initializeDatabase_'}]);
}
