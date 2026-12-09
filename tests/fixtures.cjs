const path = require('node:path');

const groups = [
  {
    name: '文字樹組',
    members: [
      { name: '林芊妤', className: '二年甲班', seat: '1' },
      { name: '王承諺', className: '二年甲班', seat: '2' },
      { name: '陳以恬', className: '二年甲班', seat: '3' },
    ],
    works: [
      { title: '小狐狸的安全密碼', topic: '個人資料保護', audience: '國小低年級', creators: [0, 1] },
      { title: '帶著燈籠辨識消息', topic: '假訊息辨識', audience: '國小中年級', creators: [1, 2] },
      { title: '影子的網路朋友', topic: '網路交友', audience: '幼兒園', creators: [0, 1, 2] },
    ],
  },
  {
    name: '綠窗組',
    members: [
      { name: '何諭庭', className: '201', seat: '04' },
      { name: '許以晨', className: '201', seat: '05' },
    ],
    works: [
      { title: '小河馬的網路市集', topic: '網路交易', audience: '國小高年級', creators: [0] },
      { title: '收回星期天', topic: '網路沉迷', audience: '國中', creators: [1] },
    ],
  },
  {
    name: '山果組',
    members: [
      { name: '謝姿彤', className: '202', seat: '2' },
      { name: '張昱辰', className: '202', seat: '3' },
    ],
    works: [
      { title: '看不見的橡皮擦', topic: '網路霸凌', audience: '國小中年級', creators: [0, 1] },
    ],
  },
];

function pdfFixture({ pages = [[320, 450], [720, 400]], padding = 0, author = 'Fixture Maker' } = {}) {
  const escapePdfString = (value) => value.replace(/[\\()]/g, '\\$&');
  const pageList = pages.map((_, index) => (4 + index * 2) + ' 0 R').join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pageList + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, [width, height]] of pages.entries()) {
    const text = 'BT /F1 18 Tf 20 ' + (height - 35) + ' Td (Fixture Page ' + (index + 1) + ') Tj ET\n';
    const stream = text + (index === 0 && padding ? '%' + 'p'.repeat(padding) + '\n' : '');
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + width + ' ' + height + '] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (5 + index * 2) + ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + 'endstream',
    );
  }
  objects.push('<< /Author (' + escapePdfString(author) + ') /Title (Browser fixture) >>');
  const chunks = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let offset = chunks[0].length;
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(offset);
    const chunk = Buffer.from((index + 1) + ' 0 obj\n' + object + '\nendobj\n');
    chunks.push(chunk);
    offset += chunk.length;
  });
  const xref = offset;
  const xrefEntries = offsets.slice(1).map((entry) => String(entry).padStart(10, '0') + ' 00000 n \n').join('');
  chunks.push(Buffer.from('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + xrefEntries
    + 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R /Info ' + objects.length + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'));
  return Buffer.concat(chunks);
}

function pdfInput(name = '內含真實姓名的原始檔名.pdf', options) {
  return { name, mimeType: 'application/pdf', buffer: pdfFixture(options) };
}

function pdfAssetRoot() {
  return path.resolve(path.dirname(require.resolve('pdfjs-dist/build/pdf.mjs')), '..');
}

module.exports = { groups, pdfFixture, pdfInput, pdfAssetRoot };
