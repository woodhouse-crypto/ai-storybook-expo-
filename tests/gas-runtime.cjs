const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const projectRoot = path.resolve(__dirname, '..');

function createGasRuntime(options = {}) {
  const properties = new Map();
  const caches = new Map();
  const files = new Map();
  const folders = new Map();
  const workbooks = new Map();
  const uploads = new Map();
  const driveRequests = [];
  const driveFailures = [];
  const logs = [];
  let lockHeld = false;
  let idSequence = 0;
  let activeEmail = 'teacher@example.edu.tw';
  let ownerEmail = activeEmail;
  let millis = Date.parse('2026-12-10T02:00:00.000Z');

  const nextId = (prefix) => prefix + '-' + (++idSequence);
  const bytes = (value) => [...Buffer.from(value)].map((item) => item > 127 ? item - 256 : item);
  const present = (value) => value !== '' && value !== undefined;
  const iterator = (items) => {
    let index = 0;
    return { hasNext: () => index < items.length, next: () => items[index++] };
  };

  class FakeSheet {
    constructor(name) {
      this.name = name;
      this.rows = [];
      this.frozenRows = 0;
      this.formulas = new Map();
    }
    getName() { return this.name; }
    getLastRow() {
      return this.rows.reduce((count, row, index) => row.some(present) ? index + 1 : count, 0);
    }
    getLastColumn() {
      return this.rows.reduce((count, row) => Math.max(count, row.reduce((last, cell, column) => present(cell) ? column + 1 : last, 0)), 0);
    }
    getMaxRows() { return Math.max(1000, this.rows.length); }
    getMaxColumns() { return Math.max(26, this.getLastColumn()); }
    appendRow(values) {
      this.getRange(this.getLastRow() + 1, 1, 1, values.length).setValues([values]);
      return this;
    }
    deleteRow(row) { this.rows.splice(row - 1, 1); return this; }
    deleteRows(row, count) { this.rows.splice(row - 1, count); return this; }
    insertRowsAfter(row, count) {
      this.rows.splice(row, 0, ...Array.from({ length: count }, () => []));
      return this;
    }
    getFrozenRows() { return this.frozenRows; }
    setFrozenRows(count) { this.frozenRows = count; return this; }
    autoResizeColumns() { return this; }
    getDataRange() {
      return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
    }
    clearContents() { this.rows = []; this.formulas.clear(); return this; }
    clear() { return this.clearContents(); }
    getRange(row, column, height = 1, width = 1) {
      if (![row, column, height, width].every((value) => Number.isInteger(value) && value > 0)) {
        throw new Error('Invalid sheet range');
      }
      const sheet = this;
      const read = (convert) => Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_item, c) => convert(sheet.rows[row + r - 1]?.[column + c - 1] ?? '', row + r, column + c)));
      const range = {
        getValues: () => read((value) => value),
        getDisplayValues: () => read((value) => String(value)),
        getFormulas: () => read((_value, r, c) => sheet.formulas.get(r + ',' + c) || ''),
        getValue: () => range.getValues()[0][0],
        getRow: () => row,
        getColumn: () => column,
        getNumRows: () => height,
        getNumColumns: () => width,
        setValues(values) {
          if (values.length !== height || values.some((line) => line.length !== width)) throw new Error('Invalid sheet values');
          for (let r = 0; r < height; r++) {
            const existing = sheet.rows[row + r - 1] ||= [];
            for (let c = 0; c < width; c++) {
              const key = (row + r) + ',' + (column + c);
              const value = values[r][c];
              sheet.formulas.delete(key);
              if (typeof value === 'string' && value.startsWith('=')) sheet.formulas.set(key, value);
              existing[column + c - 1] = value;
            }
          }
          return range;
        },
        setValue: (value) => range.setValues([[value]]),
        clearContent: () => range.setValues(Array.from({ length: height }, () => Array(width).fill(''))),
        setNumberFormat: () => range,
        setFontWeight: () => range,
        setBackground: () => range,
        setWrap: () => range,
        createTextFinder(search) {
          let entireCell = false;
          let matchCase = false;
          const finder = {
            matchEntireCell(value) { entireCell = value; return finder; },
            matchCase(value) { matchCase = value; return finder; },
            findAll() {
              const matches = [];
              read((value, r, c) => {
                const cell = matchCase ? String(value) : String(value).toLowerCase();
                const term = matchCase ? String(search) : String(search).toLowerCase();
                if (entireCell ? cell === term : cell.includes(term)) matches.push(sheet.getRange(r, c));
              });
              return matches;
            },
            findNext() { return finder.findAll()[0] || null; },
          };
          return finder;
        },
      };
      return range;
    }
    createTextFinder(search) { return this.getDataRange().createTextFinder(search); }
  }

  class FakeWorkbook {
    constructor(id) {
      this.id = id;
      this.name = '測試資料庫';
      this.sheets = new Map();
      this.sheets.set('Sheet1', new FakeSheet('Sheet1'));
    }
    getId() { return this.id; }
    getName() { return this.name; }
    getUrl() { return 'https://example.invalid/spreadsheets/' + this.id; }
    getSheets() { return [...this.sheets.values()]; }
    getSheetByName(name) { return this.sheets.get(name) || null; }
    insertSheet(name) {
      if (this.sheets.has(name)) throw new Error('Duplicate sheet');
      const sheet = new FakeSheet(name);
      this.sheets.set(name, sheet);
      return sheet;
    }
    deleteSheet(sheet) { this.sheets.delete(sheet.getName()); }
    setSpreadsheetTimeZone(zone) { this.zone = zone; return this; }
    getSpreadsheetTimeZone() { return this.zone || 'Asia/Taipei'; }
  }

  class FakeBlob {
    constructor(data, mimeType, name) {
      this.data = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
      this.mimeType = mimeType || 'application/octet-stream';
      this.name = name || 'untitled';
    }
    getBytes() { return bytes(this.data); }
    getContentType() { return this.mimeType; }
    getName() { return this.name; }
    getDataAsString() { return this.data.toString('utf8'); }
    setName(name) { this.name = name; return this; }
    setContentType(type) { this.mimeType = type; return this; }
  }

  class FakeFile {
    constructor(blob, folder) {
      this.id = nextId('file');
      this.blob = blob;
      this.folder = folder;
      this.name = blob.getName();
      this.created = new Date(millis);
      this.trashed = false;
      this.access = 'PRIVATE';
      files.set(this.id, this);
    }
    getId() { return this.id; }
    getName() { return this.name; }
    setName(name) { this.name = name; return this; }
    getBlob() { return this.blob; }
    getSize() { return this.blob.data.length; }
    getMimeType() { return this.blob.getContentType(); }
    getDateCreated() { return this.created; }
    getLastUpdated() { return this.created; }
    getParents() { return iterator([this.folder]); }
    setTrashed(value) { this.trashed = value; return this; }
    isTrashed() { return this.trashed; }
    getSharingAccess() { return this.access; }
    getEditors() { return []; }
    getViewers() { return []; }
    setSharing(access) { this.access = access; return this; }
    getUrl() { return 'https://example.invalid/drive/' + this.id; }
  }

  class FakeFolder extends FakeFile {
    constructor(name, parent) {
      super(new FakeBlob('', 'application/vnd.google-apps.folder', name), parent);
      files.delete(this.id);
      this.id = nextId('folder');
      folders.set(this.id, this);
    }
    createFolder(name) { return new FakeFolder(name, this); }
    createFile(blob, content, mime) {
      return new FakeFile(blob instanceof FakeBlob ? blob : new FakeBlob(content, mime, blob), this);
    }
    getFolders() { return iterator([...folders.values()].filter((folder) => folder.folder === this && !folder.trashed)); }
    getFiles() { return iterator([...files.values()].filter((file) => file.folder === this && !file.trashed)); }
    getFoldersByName(name) { return iterator([...folders.values()].filter((folder) => folder.folder === this && folder.name === name && !folder.trashed)); }
    getFilesByName(name) { return iterator([...files.values()].filter((file) => file.folder === this && file.name === name && !file.trashed)); }
  }

  const rootFolder = new FakeFolder('My Drive', null);
  const workbook = new FakeWorkbook(nextId('sheet'));
  workbooks.set(workbook.getId(), workbook);
  function httpResponse(status, data = '', headers = {}) {
    const body = typeof data === 'object' && !Buffer.isBuffer(data) ? JSON.stringify(data) : data;
    return {
      getResponseCode: () => status,
      getHeaders: () => ({ ...headers }),
      getAllHeaders: () => ({ ...headers }),
      getContent: () => bytes(body),
      getContentText: () => Buffer.from(body).toString('utf8'),
      getBlob: () => new FakeBlob(body),
    };
  }

  function fakeUrlFetch(url, config = {}) {
    const target = new URL(url);
    const headers = Object.fromEntries(Object.entries(config.headers || {}).map(([key, value]) => [key.toLowerCase(), String(value)]));
    const method = (config.method || 'get').toUpperCase();
    driveRequests.push({ method, url, headers });
    const failure = driveFailures[0];
    if (failure && (!failure.method || method === failure.method)) {
      driveFailures.shift();
      return httpResponse(failure.status);
    }
    if (headers.authorization !== 'Bearer fake-owner-access-token') return httpResponse(401);
    if (target.pathname === '/drive/v3/files/generateIds' && method === 'GET') {
      return httpResponse(200, { ids: [nextId('drive-file')] });
    }
    if (target.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const metadata = JSON.parse(config.payload || '{}');
      const destination = metadata.parents?.[0] ? folders.get(metadata.parents[0]) : rootFolder;
      if (!destination) return httpResponse(404);
      const session = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=' + nextId('upload');
      uploads.set(session, { destination, metadata, total: Number(headers['x-upload-content-length']), parts: [], offset: 0 });
      return httpResponse(200, '', { Location: session });
    }
    const upload = uploads.get(url);
    if (upload && method === 'DELETE') {
      uploads.delete(url);
      return httpResponse(204);
    }
    if (upload && method === 'PUT') {
      if (upload.file) return httpResponse(200, { id: upload.file.id, size: String(upload.file.getSize()), name: upload.file.name });
      const contentRange = headers['content-range'] || '';
      const reportOffset = () => httpResponse(308, '', upload.offset ? { Range: 'bytes=0-' + (upload.offset - 1) } : {});
      if (/^bytes \*\/\d+$/.test(contentRange)) return reportOffset();
      const [, start, end, total] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange) || [];
      const chunk = Buffer.from(config.payload || []);
      if (!start || Number(start) !== upload.offset || Number(total) !== upload.total || chunk.length !== Number(end) - Number(start) + 1) {
        return httpResponse(400);
      }
      if (Number(end) + 1 < upload.total && chunk.length % (256 * 1024) !== 0) return httpResponse(400);
      upload.parts.push(chunk);
      upload.offset += chunk.length;
      if (upload.offset < upload.total) return reportOffset();
      const blob = new FakeBlob(Buffer.concat(upload.parts), upload.metadata.mimeType || 'application/pdf', upload.metadata.name);
      upload.file = upload.destination.createFile(blob);
      if (upload.metadata.id) {
        files.delete(upload.file.id);
        upload.file.id = upload.metadata.id;
        files.set(upload.file.id, upload.file);
      }
      return httpResponse(200, { id: upload.file.id, size: String(blob.data.length), name: blob.name });
    }
    const fileId = /\/drive\/v3\/files\/([^/]+)$/.exec(target.pathname)?.[1];
    const file = fileId && files.get(decodeURIComponent(fileId));
    if (!file || file.trashed) return httpResponse(404);
    if (method === 'GET' && target.searchParams.get('alt') === 'media') {
      const data = file.blob.data;
      const header = headers.range;
      if (!header) return httpResponse(200, data);
      const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header) || [];
      if (first === undefined || (!first && !last)) return httpResponse(416);
      const start = first ? Number(first) : Math.max(0, data.length - Number(last));
      const end = first && last ? Math.min(data.length - 1, Number(last)) : data.length - 1;
      if (start > end) return httpResponse(416);
      return httpResponse(206, data.subarray(start, end + 1), { 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length });
    }
    return httpResponse(200, { id: file.id, name: file.name, size: String(file.getSize()), mimeType: file.getMimeType(), parents: [file.folder?.id], trashed: file.trashed });
  }

  const propertyStore = {
    getProperty: (key) => properties.get(key) ?? null,
    getProperties: () => Object.fromEntries(properties),
    setProperty(key, value) { properties.set(key, String(value)); return this; },
    setProperties(values, deleteOthers) {
      if (deleteOthers) properties.clear();
      for (const [key, value] of Object.entries(values)) this.setProperty(key, value);
      return this;
    },
    deleteProperty(key) { properties.delete(key); return this; },
    deleteAllProperties() { properties.clear(); return this; },
  };
  const cacheStore = {
    get(key) {
      const entry = caches.get(key);
      return entry && entry.expires > millis ? entry.value : null;
    },
    put(key, value, seconds = 600) { caches.set(key, { value: String(value), expires: millis + seconds * 1000 }); },
    remove: (key) => caches.delete(key),
    removeAll(keys) { for (const key of keys) this.remove(key); },
    getAll(keys) { return Object.fromEntries(keys.flatMap((key) => this.get(key) === null ? [] : [[key, this.get(key)]])); },
    putAll(values, seconds) { for (const [key, value] of Object.entries(values)) this.put(key, value, seconds); },
  };
  const services = {
    PropertiesService: { getScriptProperties: () => propertyStore },
    CacheService: { getScriptCache: () => cacheStore },
    UrlFetchApp: { fetch: fakeUrlFetch, fetchAll: (requests) => requests.map(({ url, ...config }) => fakeUrlFetch(url, config)) },
    SpreadsheetApp: {
      getActive: () => workbook,
      getActiveSpreadsheet: () => workbook,
      openById(id) {
        if (!workbooks.has(id)) throw new Error('Workbook missing');
        return workbooks.get(id);
      },
      create(name) {
        const created = new FakeWorkbook(nextId('sheet'));
        created.name = name;
        workbooks.set(created.getId(), created);
        return created;
      },
      flush() {},
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => ownerEmail }),
      getScriptTimeZone: () => 'Asia/Taipei',
    },
    ScriptApp: {
      getOAuthToken: () => 'fake-owner-access-token',
      getService: () => ({ getUrl: () => 'https://example.invalid/web-app' }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock() {
          if (lockHeld) return false;
          lockHeld = true;
          return true;
        },
        waitLock() { if (!this.tryLock()) throw new Error('Fake lock timeout'); },
        hasLock: () => lockHeld,
        releaseLock() { lockHeld = false; },
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256', SHA_1: 'sha1', MD5: 'md5' },
      Charset: { UTF_8: 'utf8' },
      getUuid: () => crypto.randomUUID(),
      computeDigest(algorithm, value) {
        return bytes(crypto.createHash(algorithm).update(Buffer.from(value)).digest());
      },
      computeHmacSha256Signature(value, key) {
        return bytes(crypto.createHmac('sha256', Buffer.from(key)).update(Buffer.from(value)).digest());
      },
      base64Encode: (value) => Buffer.from(value).toString('base64'),
      base64Decode: (value) => bytes(Buffer.from(value, 'base64')),
      base64EncodeWebSafe: (value) => Buffer.from(value).toString('base64url'),
      base64DecodeWebSafe: (value) => bytes(Buffer.from(value, 'base64url')),
      newBlob: (data, type, name) => new FakeBlob(data, type, name),
      formatDate(date, zone) {
        return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(date);
      },
      sleep() {},
    },
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE', ANYONE: 'ANYONE' },
      Permission: { VIEW: 'VIEW' },
      getRootFolder: () => rootFolder,
      getFolderById(id) {
        if (!folders.has(id)) throw new Error('Folder missing');
        return folders.get(id);
      },
      getFileById(id) {
        if (!files.has(id)) throw new Error('File missing');
        return files.get(id);
      },
      createFolder: (name) => rootFolder.createFolder(name),
      createFile: (...args) => rootFolder.createFile(...args),
      getFoldersByName: (name) => rootFolder.getFoldersByName(name),
    },
    console: {
      log: (...values) => logs.push(values),
      error: (...values) => logs.push(values),
      warn: (...values) => logs.push(values),
    },
    Logger: { log: (...values) => logs.push(values) },
  };
  class FakeDate extends Date {
    constructor(...values) { super(...(values.length ? values : [millis])); }
    static now() { return millis; }
  }
  const context = vm.createContext({ ...services, Date: FakeDate, ...options.globals });
  const serviceDir = path.join(projectRoot, 'apps-script');
  for (const name of fs.readdirSync(serviceDir).filter((name) => name.endsWith('.gs')).sort()) {
    vm.runInContext(fs.readFileSync(path.join(serviceDir, name), 'utf8'), context, { filename: name });
  }
  return {
    workbook,
    properties,
    files,
    folders,
    logs,
    driveRequests,
    failNextDriveRequest(status, method) { driveFailures.push({ status, method }); },
    setActiveEmail(email) { activeEmail = email; },
    setOwnerEmail(email) { ownerEmail = email; },
    advance(ms) { millis += ms; },
    call(name, ...args) {
      if (!/^\w+$/.test(name)) throw new Error('Invalid function name');
      context.__testArgs = structuredClone(args);
      try { return structuredClone(vm.runInContext(name + '(...__testArgs)', context)); }
      finally { delete context.__testArgs; }
    },
  };
}

module.exports = { createGasRuntime, projectRoot };
