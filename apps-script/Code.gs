const BOOKSHELF_SHEETS_ = {
  Settings: ['key', 'value'],
  Students: ['id', 'className', 'seat', 'name', 'groupId', 'authHash', 'createdAt'],
  Groups: ['id', 'name', 'className', 'code', 'status', 'createdAt'],
  Codes: ['id', 'hash', 'className', 'seat', 'status', 'createdAt'],
  Works: ['id', 'code', 'title', 'groupId', 'topic', 'audience', 'ownerId', 'creatorIds', 'pdfId', 'coverId', 'pages', 'bytes', 'originalName', 'uploadStatus', 'version', 'status', 'requestId', 'createdAt', 'updatedAt'],
  Creators: ['workId', 'studentId'],
  Reviews: ['id', 'studentId', 'workId', 'type', 'knowledge', 'story', 'audience', 'visual', 'creativity', 'total', 'feedback', 'revision', 'requestId', 'createdAt', 'updatedAt'],
  TeacherScores: ['workId', 'knowledge', 'story', 'audience', 'visual', 'creativity', 'total', 'feedback', 'updatedAt'],
  PublishedAwards: ['publicationId', 'key', 'workId', 'code', 'title', 'average', 'peerCount', 'creatorNames'],
  Summary: ['category', 'id', 'title', 'creators', 'teacher', 'selfAverage', 'selfCount', 'peerAverage', 'peerCount', 'weightedScore', 'details'],
};

const BOOKSHELF_CRITERIA_ = ['knowledge', 'story', 'audience', 'visual', 'creativity'];
const BOOKSHELF_AWARDS_ = [
  ['overall', '最佳繪本獎'],
  ['knowledge', '最佳知識傳遞獎'],
  ['story', '最佳故事獎'],
  ['audience', '最佳兒童讀物獎'],
  ['visual', '最佳視覺呈現獎'],
  ['creativity', '最佳創意獎'],
];
const BOOKSHELF_DEFAULTS_ = {
  school: '新北高中',
  course: '媒體識讀與資訊策展',
  title: 'AI 數位素養繪本成果展',
  teacher: '張木嘉老師',
  subtitle: '用故事傳遞知識，讓創意被看見。',
  workType: '繪本',
  timezone: 'Asia/Taipei',
  phase: 1,
  pdfMaxMb: 20,
  minimumPeer: 3,
  weights: { teacher: 70, peer: 20, self: 10 },
  gradeStrategy: 'average',
  rubric: [
    { name: '數位素養知識', description: '知識正確，能清楚傳達數位素養觀念。', weight: 30 },
    { name: '故事內容設計', description: '劇情完整、流暢、有趣，能自然融入數位素養知識。', weight: 25 },
    { name: '閱讀對象適切性', description: '文字、情節及知識難度符合預計閱讀對象的年齡及理解能力。', weight: 20 },
    { name: '圖文呈現', description: '圖片與文字相互呼應，角色形象一致，整體閱讀清楚。', weight: 15 },
    { name: '創意與完整度', description: '作品具有特色，內容完整，展現創作巧思。', weight: 10 },
  ],
  publication: { id: '', keys: [], revealCreators: false },
};

function initializeDatabase_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) fail_('SETUP', '請從預計作為資料庫的 Google 試算表開啟 Apps Script。');
  return locked_(() => {
    const properties = PropertiesService.getScriptProperties();
    const savedId = properties.getProperty('SPREADSHEET_ID');
    if (savedId && savedId !== spreadsheet.getId()) {
      fail_('SETUP', '此專案已經連接其他試算表。請建立獨立的 Apps Script 專案。');
    }
    properties.setProperty('SPREADSHEET_ID', spreadsheet.getId());
    if (!properties.getProperty('SESSION_SIGNING_KEY')) {
      properties.setProperty('SESSION_SIGNING_KEY', randomSecret_());
    }

    spreadsheet.setSpreadsheetTimeZone(BOOKSHELF_DEFAULTS_.timezone);
    Object.entries(BOOKSHELF_SHEETS_).forEach(([name, columns]) => {
      const sheet = spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
      if (!sheet.getLastRow()) {
        sheet.getRange(1, 1, 1, columns.length).setValues([columns]);
        sheet.setFrozenRows(1);
      } else if (sheet.getRange(1, 1, 1, columns.length).getValues()[0].join() !== columns.join()) {
        fail_('SETUP', '工作表 ' + name + ' 含有其他欄位。請使用獨立試算表。');
      }
    });
    if (!tables_('Settings').Settings.length) {
      appendRows_('Settings', [{ key: 'activity', value: JSON.stringify(BOOKSHELF_DEFAULTS_) }]);
    }
    if (typeof pdfInitialize_ === 'function') pdfInitialize_(properties.getProperty('DRIVE_PARENT_ID'));
    return { message: '初始化完成。請在指令碼屬性設定 ADMIN_EMAIL。' };
  });
}

function rpc(action, payload, token) {
  try {
    if (typeof action !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]{1,60}$/.test(action)) {
      fail_('ACTION', '找不到這個功能。');
    }
    const input = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const writes = [
      'register', 'issueCodes', 'saveWork', 'setWorkStatus', 'saveReview', 'saveTeacherScore',
      'setSettings', 'publishAwards', 'refreshSummary',
    ];
    const run = () => handleAction_(action, input, authenticate_());
    const data = writes.includes(action) ? locked_(run) : run();
    return { ok: true, data };
  } catch (error) {
    if (error && error.publicCode) {
      return { ok: false, error: { code: error.publicCode, message: error.message } };
    }
    console.error('RPC ' + action, error && error.stack ? error.stack : String(error));
    return { ok: false, error: { code: 'SERVER', message: '系統暫時無法處理這項操作，請稍後重試。' } };
  }
}

function handleAction_(action, input, actor) {
  switch (action) {
    case 'bootstrap': return exhibition_(actor);
    case 'me':
      requireActor_(actor, 'student', 'teacher');
      return exhibition_(actor);
    case 'login': return exhibition_(actor);
    case 'register': return register_(input, actor);
    case 'roster': return roster_(actor);
    case 'saveWork': return saveWork_(input, actor);
    case 'getReview': return getReview_(input, actor);
    case 'saveReview': return saveReview_(input, actor);
    case 'admin': return teacherData_(actor);
    case 'issueCodes': fail_('FORBIDDEN', '登入代碼功能已停用。');
    case 'setWorkStatus':
      requireActor_(actor, 'teacher');
      return setWorkStatus_(input);
    case 'saveTeacherScore':
      requireActor_(actor, 'teacher');
      return saveTeacherScore_(input);
    case 'setSettings':
      requireActor_(actor, 'teacher');
      return setSettings_(input);
    case 'publishAwards':
      requireActor_(actor, 'teacher');
      return publishAwards_(input);
    case 'exportData':
      requireActor_(actor, 'teacher');
      return exportData_(input);
    case 'refreshSummary':
      requireActor_(actor, 'teacher');
      return refreshSummary_();
    default:
      if (action.startsWith('pdf') && typeof pdfAction_ === 'function') {
        return pdfAction_(action, input, actor);
      }
      fail_('ACTION', '找不到這個功能。');
  }
}

function fail_(code, message) {
  const error = new Error(message);
  error.publicCode = code;
  throw error;
}

function locked_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail_('BUSY', '目前多人正在儲存，請稍候再送出。');
  try {
    const result = callback();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function db_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) fail_('SETUP', '資料庫尚未初始化，請聯絡授課教師。');
  return SpreadsheetApp.openById(id);
}

function tables_(...names) {
  const database = db_();
  const data = {};
  names.forEach(name => {
    const sheet = database.getSheetByName(name);
    if (!sheet) fail_('SETUP', '資料庫缺少 ' + name + ' 工作表，請聯絡授課教師。');
    const count = sheet.getLastRow() - 1;
    const columns = BOOKSHELF_SHEETS_[name];
    const rows = count > 0 ? sheet.getRange(2, 1, count, columns.length).getValues() : [];
    data[name] = rows.map((values, index) => decodedRow_(name, index + 2, values))
      .filter(row => row[columns[0]] !== '');
  });
  return data;
}

function decodedRow_(name, rowNumber, values) {
  const row = { row: rowNumber };
  BOOKSHELF_SHEETS_[name].forEach((column, offset) => {
    const value = values[offset];
    row[column] = typeof value === 'string' && value.startsWith('\u200b') ? value.slice(1) :
      value instanceof Date ? value.toISOString() : value;
  });
  return row;
}

function reviewLinks_(studentId) {
  const sheet = db_().getSheetByName('Reviews');
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];
  return sheet.getRange(2, 2, count, 2).getValues().flatMap(([reviewer, workId], index) =>
    reviewer === studentId ? [{ row: index + 2, studentId, workId }] : []);
}

function fullReview_(reference) {
  if (!reference) return null;
  const sheet = db_().getSheetByName('Reviews');
  const values = sheet.getRange(reference.row, 1, 1, BOOKSHELF_SHEETS_.Reviews.length).getValues()[0];
  if (values[1] !== reference.studentId || values[2] !== reference.workId) {
    fail_('CONFLICT', '評量資料正在更新，請重新開啟這件作品。');
  }
  return decodedRow_('Reviews', reference.row, values);
}

function sheetValues_(name, rows) {
  return rows.map(row => BOOKSHELF_SHEETS_[name].map(column => {
    const value = row[column];
    if (value == null) return '';
    if (typeof value === 'string' && /^[\s\u200b]*[=+\-@]/.test(value)) return '\u200b' + value;
    return value;
  }));
}

function ensureRows_(sheet, lastRow) {
  const maxRows = sheet.getMaxRows();
  if (lastRow > maxRows) sheet.insertRowsAfter(maxRows, Math.max(lastRow - maxRows, 100));
}

function appendRows_(name, rows) {
  if (!rows.length) return;
  const sheet = db_().getSheetByName(name);
  const first = sheet.getLastRow() + 1;
  ensureRows_(sheet, first + rows.length - 1);
  sheet.getRange(first, 1, rows.length, BOOKSHELF_SHEETS_[name].length).setValues(sheetValues_(name, rows));
}

function writeRow_(name, value) {
  if (!value.row) {
    appendRows_(name, [value]);
    return;
  }
  db_().getSheetByName(name).getRange(value.row, 1, 1, BOOKSHELF_SHEETS_[name].length)
    .setValues(sheetValues_(name, [value]));
}

function replaceRows_(name, rows) {
  const sheet = db_().getSheetByName(name);
  const oldCount = sheet.getLastRow() - 1;
  const count = BOOKSHELF_SHEETS_[name].length;
  if (rows.length) {
    ensureRows_(sheet, rows.length + 1);
    sheet.getRange(2, 1, rows.length, count).setValues(sheetValues_(name, rows));
  }
  if (oldCount > rows.length) {
    sheet.getRange(rows.length + 2, 1, oldCount - rows.length, count).clearContent();
  }
}

function settings_() {
  const row = tables_('Settings').Settings.find(setting => setting.key === 'activity');
  return row ? { ...BOOKSHELF_DEFAULTS_, ...JSON.parse(row.value) } : { ...BOOKSHELF_DEFAULTS_ };
}

function writeSettings_(settings) {
  const existing = tables_('Settings').Settings.find(setting => setting.key === 'activity');
  writeRow_('Settings', { ...existing, key: 'activity', value: JSON.stringify(settings) });
}

function publicSettings_(settings) {
  const { school, course, title, teacher, subtitle, workType, phase, timezone, pdfMaxMb, rubric } = settings;
  return { school, course, title, teacher, subtitle, workType, phase, timezone, pdfMaxMb, rubric };
}

function randomSecret_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function now_() {
  return new Date().toISOString();
}

function plain_(value, label, maximum, optional, multiline) {
  if (value == null && optional) return '';
  if (typeof value !== 'string') fail_('FIELD', '請填寫' + label + '。');
  const valueWithoutControls = multiline ?
    value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '') :
    value.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  const cleaned = valueWithoutControls.trim();
  if (!cleaned && !optional) fail_('FIELD', '請填寫' + label + '。');
  if (cleaned.length > maximum) fail_('FIELD', label + '最多可輸入 ' + maximum + ' 個字。');
  return cleaned;
}

function identity_(value) {
  return String(value).normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
}

function seatKey_(value) {
  return identity_(value).replace(/^0+(?=[0-9]+$)/, '');
}

function sameSeat_(person, className, seat) {
  return identity_(person.className) === identity_(className) && seatKey_(person.seat) === seatKey_(seat);
}

function studentSeat_(input) {
  const className = plain_(input.className, '班級', 32);
  const seat = plain_(input.seat, '座號', 16);
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(seat.normalize('NFKC'))) {
    fail_('FIELD', '座號可使用文字、數字、空白、連字號及底線。');
  }
  return { className, seat };
}

function signature_(value) {
  const secret = PropertiesService.getScriptProperties().getProperty('SESSION_SIGNING_KEY');
  if (!secret) fail_('SETUP', '登入服務尚未初始化，請聯絡授課教師。');
  const digest = Utilities.computeHmacSha256Signature(value, secret, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function equalSecrets_(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  let difference = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    difference |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function authenticate_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!/^[^@\s]+@g\.ntsh\.ntpc\.edu\.tw$/.test(email)) fail_('AUTH', '請使用新北高中 Google 校務帳號登入。');
  const admin = String(PropertiesService.getScriptProperties().getProperty('ADMIN_EMAIL') || '').trim().toLowerCase();
  if (!/^[^@\s]+@g\.ntsh\.ntpc\.edu\.tw$/.test(admin)) fail_('SETUP', '尚未設定教師管理員帳號。');
  if (email === admin) return {role:'teacher',id:'teacher',groupId:''};
  const hash = signature_('google:' + email);
  const student = tables_('Students').Students.find(p => equalSecrets_(p.authHash, hash));
  return student ? {...student,role:'student'} : {role:'guest',id:'',groupId:'',authHash:hash};
}
function requireActor_(actor, ...roles) {
  if (!actor || !roles.includes(actor.role)) fail_('FORBIDDEN', '您沒有存取此功能的權限。');
  return actor;
}
function userView_(actor) {
  if (actor.role === 'guest') return null;
  if (actor.role === 'teacher') return {id:actor.id,role:actor.role};
  return {...personView_(actor),role:actor.role};
}
function register_(input, actor) {
  requireActor_(actor,'guest');
  if (settings_().phase !== 1) fail_('PHASE','目前尚未開放作品登錄。');
  const {Students,Groups} = tables_('Students','Groups');
  const {className,seat} = studentSeat_(input);
  const name = plain_(input.name,'姓名',64);
  const groupName = plain_(input.groupName,'組別名稱',48);
  if (Students.some(p => sameSeat_(p,className,seat))) fail_('DUPLICATE','此班級座號已有身分，請教師確認並移轉既有資料。');
  let group = Groups.find(g => g.status === 'active' && identity_(g.className) === identity_(className) && identity_(g.name) === identity_(groupName));
  if (!group) {
    group = {id:Utilities.getUuid(),name:groupName,className,code:'',status:'active',createdAt:now_()};
    appendRows_('Groups',[group]);
  }
  const student = {id:Utilities.getUuid(),className,seat,name,groupId:group.id,authHash:actor.authHash,createdAt:now_()};
  appendRows_('Students',[student]);
  return {user:userView_({...student,role:'student'}),group:groupView_(group)};
}

function groupView_(group) {
  const { id, name, className, status } = group;
  return { id, name, className, status };
}

function personView_(student) {
  const { id, className, seat, name, groupId } = student;
  return { id, className: String(className), seat: String(seat), name: String(name), groupId };
}
