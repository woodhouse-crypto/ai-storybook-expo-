const PDF_CHUNK_BYTES_ = 768 * 1024;
const PDF_RANGE_BYTES_ = 512 * 1024;
const PDF_COVER_BYTES_ = 350 * 1024;
const PDF_UPLOAD_AGE_ = 12 * 60 * 60 * 1000;
const PDF_UPLOAD_PREFIX_ = 'PDF_UPLOAD_';
const PDF_DRIVE_ORIGIN_ = 'https://www.googleapis.com';

function pdfInitialize_(parentFolderId) {
  const properties = PropertiesService.getScriptProperties();
  const existing = properties.getProperty('DRIVE_PARENT_ID');
  const parent = parentFolderId ? DriveApp.getFolderById(parentFolderId) :
    existing ? DriveApp.getFolderById(existing) : DriveApp.createFolder('AI數位素養繪本成果展');
  if (parent.getSharingAccess() !== DriveApp.Access.PRIVATE ||
      parent.getEditors().length || parent.getViewers().length) {
    fail_('DRIVE_PRIVACY', '請指定僅由部署帳號存取的私人 Google Drive 資料夾。');
  }
  const folderId = parent.getId();
  if (existing && existing !== folderId) {
    fail_('DRIVE_FOLDER_CHANGED', '此活動已綁定儲存資料夾。請保留原資料夾，或以新專案初始化另一場活動。');
  }
  const pdfFolderId = properties.getProperty('DRIVE_PDF_ID') ||
    parent.createFolder('PDF作品').getId();
  const coverFolderId = properties.getProperty('DRIVE_COVER_ID') ||
    parent.createFolder('封面縮圖').getId();
  properties.setProperties({
    DRIVE_PARENT_ID: folderId, DRIVE_PDF_ID: pdfFolderId, DRIVE_COVER_ID: coverFolderId
  });
  return {folderId, pdfFolderId, coverFolderId};
}

function pdfAction_(action, payload, actor) {
  switch (action) {
    case 'pdfBegin': return pdfBegin_(payload, actor);
    case 'pdfChunk': return pdfChunk_(payload, actor);
    case 'pdfFinish': return pdfFinish_(payload, actor);
    case 'pdfAbort': return pdfAbort_(payload, actor);
    case 'pdfRead': return pdfRead_(payload, actor);
    case 'pdfCover': return pdfCover_(payload, actor);
    case 'pdfReplaceCover': return pdfReplaceCover_(payload, actor);
    case 'pdfStatus': return pdfStatus_(payload, actor);
    case 'pdfCleanAbandoned':
      requireActor_(actor, 'teacher');
      return pdfCleanAbandoned_();
    default: fail_('UNKNOWN_ACTION', '找不到這項 PDF 操作。');
  }
}

function pdfProperties_() {
  return PropertiesService.getScriptProperties();
}

function pdfFolder_(property) {
  const id = pdfProperties_().getProperty(property);
  if (!id) fail_('DRIVE_NOT_READY', 'Google Drive 儲存位置尚未設定，請聯絡教師。');
  return id;
}

function pdfId_(value) {
  if (typeof value !== 'string' || !/^[\w-]{16,90}$/.test(value)) {
    fail_('UPLOAD_ID', '上傳識別碼無效，請重新選擇 PDF。');
  }
  return value;
}

function pdfOwner_(actor) {
  return actor.role + ':' + actor.id;
}

function pdfUploadPermission_(actor, workId) {
  requireActor_(actor, 'teacher', 'student');
  if (actor.role === 'student' && Number(settings_().phase) !== 1) {
    fail_('REGISTRATION_CLOSED', '目前尚未開放作品登錄。');
  }
  if (workId) workForManage_(workId, actor);
}

function pdfUploadRecord_(uploadId, actor, retryAllowed) {
  const id = pdfId_(uploadId);
  const raw = pdfProperties_().getProperty(PDF_UPLOAD_PREFIX_ + id);
  const record = raw && JSON.parse(raw);
  if (!record || Date.now() - record.createdAt > PDF_UPLOAD_AGE_) {
    if (retryAllowed) return null;
    fail_('UPLOAD_EXPIRED', '暫存上傳已逾期，請重新選擇 PDF。');
  }
  if (record.owner !== pdfOwner_(actor)) fail_('FORBIDDEN', '您沒有存取此功能的權限。');
  return record;
}

function pdfWriteRecord_(record) {
  pdfProperties_().setProperty(PDF_UPLOAD_PREFIX_ + record.id, JSON.stringify(record));
}

function pdfDriveFetch_(url, options) {
  if (typeof url !== 'string' || !/^https:\/\/www\.googleapis\.com\/(?:upload\/)?drive\/v3\//.test(url)) {
    fail_('DRIVE_RESPONSE', 'Google Drive 回應異常，請教師確認連線設定。');
  }
  const headers = Object.assign({}, options && options.headers, {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
  });
  try {
    return UrlFetchApp.fetch(url, Object.assign({}, options, {
      headers, muteHttpExceptions: true, followRedirects: false
    }));
  } catch (_) {
    fail_('DRIVE_NETWORK', 'Google Drive 連線中斷，請稍候重試。');
  }
}

function pdfHeader_(response, name) {
  const headers = response.getAllHeaders();
  const key = Object.keys(headers).find(function(candidate) {
    return candidate.toLowerCase() === name.toLowerCase();
  });
  const value = key && headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function pdfDriveRetry_(response, message) {
  const status = response.getResponseCode();
  if (status === 401 || status === 403) {
    fail_('DRIVE_ACCESS', 'Google Drive 無法存取，請教師確認授權、Drive API 及資料夾權限。');
  }
  if (status === 429 || status >= 500) {
    fail_('DRIVE_BUSY', 'Google Drive 暫時忙碌，請稍後重試。');
  }
  fail_('DRIVE_REQUEST', message || 'Google Drive 暫時無法處理這項操作，請重新整理後重試。');
}

function pdfFileMetadata_(id) {
  const response = pdfDriveFetch_(PDF_DRIVE_ORIGIN_ + '/drive/v3/files/' +
    encodeURIComponent(id) + '?fields=id,size,trashed,mimeType,parents');
  if (response.getResponseCode() === 404) return null;
  if (response.getResponseCode() !== 200) pdfDriveRetry_(response);
  return JSON.parse(response.getContentText());
}

function pdfStartSession_(record) {
  const idResponse = pdfDriveFetch_(PDF_DRIVE_ORIGIN_ +
    '/drive/v3/files/generateIds?count=1&space=drive&type=files');
  if (idResponse.getResponseCode() !== 200) pdfDriveRetry_(idResponse);
  const generatedId = JSON.parse(idResponse.getContentText()).ids[0];
  const response = pdfDriveFetch_(PDF_DRIVE_ORIGIN_ +
    '/upload/drive/v3/files?uploadType=resumable&fields=id,size', {
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: {
        'X-Upload-Content-Type': 'application/pdf',
        'X-Upload-Content-Length': String(record.size)
      },
      payload: JSON.stringify({
        id: generatedId, name: 'pending-' + record.id + '.pdf',
        mimeType: 'application/pdf', parents: [pdfFolder_('DRIVE_PDF_ID')]
      })
    });
  if (![200, 201].includes(response.getResponseCode())) pdfDriveRetry_(response);
  const session = pdfHeader_(response, 'Location');
  if (!session || !/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(session)) {
    fail_('DRIVE_RESPONSE', 'Google Drive 未回傳可用的上傳連線。');
  }
  return {fileId: generatedId, session};
}

function pdfProbe_(record) {
  if (record.ready) return {offset: record.size, ready: true};
  const response = pdfDriveFetch_(record.session, {
    method: 'put',
    headers: {'Content-Range': 'bytes */' + record.size},
    payload: ''
  });
  return pdfPutStatus_(record, response);
}

function pdfPutStatus_(record, response) {
  const code = response.getResponseCode();
  if (code === 308) {
    const match = /^bytes=0-(\d+)$/.exec(pdfHeader_(response, 'Range') || '');
    return {offset: match ? Number(match[1]) + 1 : 0, ready: false};
  }
  if (code === 200 || code === 201) {
    const file = JSON.parse(response.getContentText());
    if (file.id === record.fileId && Number(file.size) === record.size) {
      return {offset: record.size, ready: true};
    }
    fail_('DRIVE_RESPONSE', 'Google Drive 回傳的檔案大小不符，請重新選擇 PDF。');
  }
  if (code === 404 || code === 410) {
    const file = pdfFileMetadata_(record.fileId);
    if (file && !file.trashed && Number(file.size) === record.size) {
      return {offset: record.size, ready: true};
    }
    fail_('UPLOAD_EXPIRED', '暫存上傳已逾期，請重新選擇 PDF。');
  }
  pdfDriveRetry_(response, 'PDF 上傳未完成，請按重試繼續。');
}

function pdfBegin_(payload, actor) {
  const id = pdfId_(payload.requestId);
  const workId = payload.workId ? String(payload.workId) : '';
  pdfUploadPermission_(actor, workId);
  const size = Number(payload.size);
  const pages = Number(payload.pages);
  const max = Number(settings_().pdfMaxMb || 20);
  if (!Number.isSafeInteger(size) || size < 64 || size > max * 1024 * 1024) {
    fail_('PDF_SIZE', 'PDF 檔案大小須小於或等於 ' + max + ' MB。');
  }
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > 10000) {
    fail_('PDF_PAGES', '無法確認 PDF 頁數，請重新選擇檔案。');
  }
  const originalName = String(payload.originalName || '繪本.pdf').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 160);
  const record = locked_(function() {
    const previous = pdfUploadRecord_(id, actor, true);
    if (previous && (previous.size !== size || previous.pages !== pages ||
        previous.workId !== workId || previous.originalName !== originalName)) {
      fail_('UPLOAD_CONFLICT', '目前上傳對應另一份 PDF，請重新選擇檔案。');
    }
    if (previous && (previous.session || previous.ready)) return previous;
    if (previous && Date.now() - previous.creatingAt < 45 * 1000) {
      fail_('UPLOAD_BUSY', '正在建立上傳連線，請稍後重試。');
    }
    const owner = pdfOwner_(actor);
    const pending = Object.entries(pdfProperties_().getProperties()).filter(function(entry) {
      if (!entry[0].startsWith(PDF_UPLOAD_PREFIX_) || entry[0] === PDF_UPLOAD_PREFIX_ + id) return false;
      const item = JSON.parse(entry[1]);
      return item.owner === owner && Date.now() - item.createdAt < PDF_UPLOAD_AGE_ && !item.committed;
    }).length;
    if (pending >= 4) fail_('UPLOAD_LIMIT', '此帳號仍有多筆未完成的上傳，請重試原有檔案或聯絡教師。');
    const now = Date.now();
    const next = {id, owner, workId, size, pages, originalName, createdAt: now, creatingAt: now};
    pdfWriteRecord_(next);
    return next;
  });
  if (record.session || record.ready) {
    return Object.assign({uploadId: id, chunkSize: PDF_CHUNK_BYTES_}, pdfProbe_(record));
  }
  try {
    const initialized = pdfStartSession_(record);
    locked_(function() {
      const current = pdfUploadRecord_(id, actor, true);
      if (!current || current.creatingAt !== record.creatingAt) {
        fail_('UPLOAD_EXPIRED', '這次上傳已取消，請重新選擇 PDF。');
      }
      pdfWriteRecord_(Object.assign(current, initialized));
    });
    return {uploadId: id, chunkSize: PDF_CHUNK_BYTES_, offset: 0, ready: false};
  } catch (error) {
    locked_(function() {
      const current = pdfUploadRecord_(id, actor, true);
      if (current && !current.session && current.creatingAt === record.creatingAt) {
        pdfProperties_().deleteProperty(PDF_UPLOAD_PREFIX_ + id);
      }
    });
    throw error;
  }
}

function pdfDecode_(data, maxBytes, kind) {
  if (typeof data !== 'string' || data.length > Math.ceil(maxBytes / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4) {
    fail_('PDF_DATA', kind + '資料格式或大小不符。');
  }
  const bytes = Utilities.base64Decode(data);
  if (!bytes.length || bytes.length > maxBytes) fail_('PDF_DATA', kind + '資料大小不符。');
  return bytes;
}

function pdfAscii_(bytes) {
  return bytes.map(function(byte) { return String.fromCharCode(byte & 255); }).join('');
}

function pdfHeaderValid_(bytes) {
  return /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(pdfAscii_(bytes.slice(0, 12)));
}

function pdfChunk_(payload, actor) {
  requireActor_(actor, 'teacher', 'student');
  const record = pdfUploadRecord_(payload.uploadId, actor);
  pdfUploadPermission_(actor, record.workId);
  if (record.ready) return {offset: record.size, ready: true};
  if (!record.session) fail_('UPLOAD_BUSY', '正在建立上傳連線，請稍後重試。');
  const start = Number(payload.offset);
  if (!Number.isSafeInteger(start) || start < 0 || start >= record.size || start % (256 * 1024)) {
    fail_('PDF_RANGE', 'PDF 上傳位置錯誤，請重試。');
  }
  const bytes = pdfDecode_(payload.data, PDF_CHUNK_BYTES_, 'PDF');
  const finish = start + bytes.length;
  if (finish > record.size || (finish !== record.size && bytes.length % (256 * 1024))) {
    fail_('PDF_RANGE', 'PDF 上傳範圍錯誤，請重試。');
  }
  if (start === 0 && !pdfHeaderValid_(bytes)) {
    fail_('PDF_INVALID', '所選檔案不是有效的 PDF。');
  }
  const response = pdfDriveFetch_(record.session, {
    method: 'put',
    contentType: 'application/pdf',
    headers: {'Content-Range': 'bytes ' + start + '-' + (finish - 1) + '/' + record.size},
    payload: bytes
  });
  if ([400, 409, 416].includes(response.getResponseCode())) return pdfProbe_(record);
  return pdfPutStatus_(record, response);
}

function pdfRange_(fileId, total, start, end) {
  const response = pdfDriveFetch_(PDF_DRIVE_ORIGIN_ + '/drive/v3/files/' +
    encodeURIComponent(fileId) + '?alt=media', {
      headers: {Range: 'bytes=' + start + '-' + (end - 1)}
    });
  const code = response.getResponseCode();
  if (code !== 206 && !(code === 200 && start === 0 && end === total)) {
    if (code === 404 || code === 410) fail_('PDF_MISSING', '找不到此作品的 PDF 檔案，請通知教師。');
    pdfDriveRetry_(response, 'PDF 讀取失敗，請重試或通知教師。');
  }
  const bytes = response.getContent();
  if (bytes.length !== end - start) fail_('DRIVE_RESPONSE', 'PDF 資料未完整送達，請重試。');
  return bytes;
}

function pdfValidateStored_(record) {
  const total = record.size;
  const read = function(start, end) { return pdfRange_(record.fileId, total, start, end); };
  if (!pdfHeaderValid_(read(0, Math.min(total, 16)))) fail_('PDF_INVALID', '所選檔案不是有效的 PDF。');
  const last = pdfAscii_(read(Math.max(0, total - 4096), total));
  const trailer = /startxref[\r\n\t ]+(\d+)[\r\n\t ]+%%EOF[\x00\r\n\t ]*$/.exec(last);
  const xref = trailer ? Number(trailer[1]) : 0;
  if (!(xref > 0 && xref < total - 5)) {
    fail_('PDF_INVALID', 'PDF 檔案的索引不完整，請重新匯出繪本後再試。');
  }
  const index = pdfAscii_(read(xref, Math.min(total, xref + 2048)));
  if (!/^xref[\r\n \t]+\d+[ \t]+\d+/.test(index) &&
      !/^\d+[ \t]+\d+[ \t]+obj\b[\s\S]*?\/Type\s*\/XRef\b/.test(index)) {
    fail_('PDF_INVALID', 'PDF 檔案的索引無法讀取，請重新匯出繪本後再試。');
  }
}

function pdfWriteCover_(data, name) {
  const bytes = pdfDecode_(data, PDF_COVER_BYTES_, '封面');
  const at = function(index) { return bytes[index] & 255; };
  if (bytes.length < 16 || at(0) !== 255 || at(1) !== 216 ||
      at(bytes.length - 2) !== 255 || at(bytes.length - 1) !== 217) {
    fail_('COVER_INVALID', '封面縮圖不是有效的 JPEG。');
  }
  const blob = Utilities.newBlob(bytes, 'image/jpeg', name);
  return DriveApp.getFolderById(pdfFolder_('DRIVE_COVER_ID')).createFile(blob).getId();
}

function pdfTrash_(id) {
  if (!id) return;
  try {
    DriveApp.getFileById(id).setTrashed(true);
  } catch (_) {
    console.warn('PDF or cover could not be moved to Drive trash.');
  }
}

function pdfFinish_(payload, actor) {
  requireActor_(actor, 'teacher', 'student');
  const record = pdfUploadRecord_(payload.uploadId, actor);
  pdfUploadPermission_(actor, record.workId);
  if (!record.ready) {
    if (!record.session || !pdfProbe_(record).ready) {
      fail_('UPLOAD_INCOMPLETE', 'PDF 檔案尚未上傳完整，請按重試繼續。');
    }
    try {
      pdfValidateStored_(record);
    } catch (error) {
      if (error.publicCode === 'PDF_INVALID') {
        pdfTrash_(record.fileId);
        pdfProperties_().deleteProperty(PDF_UPLOAD_PREFIX_ + record.id);
      }
      throw error;
    }
    let coverId = '';
    if (payload.cover) {
      try {
        coverId = pdfWriteCover_(payload.cover, 'pending-' + record.id + '.jpg');
      } catch (_) {
        // A missing or unavailable thumbnail must not cancel a valid book.
      }
    }
    let attached = false;
    try {
      locked_(function() {
        const latest = pdfUploadRecord_(record.id, actor);
        if (latest.ready || latest.fileId !== record.fileId) return;
        latest.coverId = coverId;
        latest.ready = true;
        pdfWriteRecord_(latest);
        attached = true;
      });
    } finally {
      if (!attached) pdfTrash_(coverId);
    }
  }
  return {uploadId: record.id, pages: record.pages, bytes: record.size};
}

function pdfClaim_(uploadId, actor, work) {
  const record = pdfUploadRecord_(uploadId, actor);
  if (!record.ready || !record.fileId || record.committed || (record.workId && record.workId !== work.id)) {
    fail_('UPLOAD_INCOMPLETE', '請先完成此作品的 PDF 上傳。');
  }
  DriveApp.getFileById(record.fileId).setName(work.code + '.pdf');
  if (record.coverId) {
    try {
      DriveApp.getFileById(record.coverId).setName(work.code + '.jpg');
    } catch (_) {
      pdfTrash_(record.coverId);
      record.coverId = '';
      pdfWriteRecord_(record);
    }
  }
  return {
    pdfId: record.fileId, coverId: record.coverId || '', pages: record.pages,
    bytes: record.size, uploadStatus: 'ready', originalName: record.originalName
  };
}

function pdfCommit_(uploadId, oldWork) {
  if (!uploadId) return;
  const properties = pdfProperties_();
  const key = PDF_UPLOAD_PREFIX_ + uploadId;
  const raw = properties.getProperty(key);
  if (!raw) return;
  const record = JSON.parse(raw);
  record.committed = true;
  delete record.session;
  pdfWriteRecord_(record);
  if (!oldWork) return;
  if (oldWork.pdfId && oldWork.pdfId !== record.fileId) pdfTrash_(oldWork.pdfId);
  if (oldWork.coverId && oldWork.coverId !== record.coverId) pdfTrash_(oldWork.coverId);
}

function pdfAbort_(payload, actor) {
  requireActor_(actor, 'teacher', 'student');
  return locked_(function() {
    const record = pdfUploadRecord_(payload.uploadId, actor, true);
    if (record && !record.committed) {
      const inUse = tables_('Works').Works.some(function(work) { return work.pdfId === record.fileId; });
      if (!inUse) {
        pdfTrash_(record.fileId);
        pdfTrash_(record.coverId);
      }
      pdfProperties_().deleteProperty(PDF_UPLOAD_PREFIX_ + record.id);
    }
    return {aborted: true};
  });
}

function pdfCleanAbandoned_() {
  const candidates = Object.entries(pdfProperties_().getProperties()).filter(function(entry) {
    return entry[0].startsWith(PDF_UPLOAD_PREFIX_) &&
      Date.now() - JSON.parse(entry[1]).createdAt > PDF_UPLOAD_AGE_;
  }).slice(0, 30);
  return locked_(function() {
    const protectedFiles = new Set();
    tables_('Works').Works.forEach(function(work) {
      if (work.pdfId) protectedFiles.add(work.pdfId);
      if (work.coverId) protectedFiles.add(work.coverId);
    });
    candidates.forEach(function(entry) {
      const record = JSON.parse(entry[1]);
      if (!record.committed) {
        if (!protectedFiles.has(record.fileId)) pdfTrash_(record.fileId);
        if (!protectedFiles.has(record.coverId)) pdfTrash_(record.coverId);
      }
      pdfProperties_().deleteProperty(entry[0]);
    });
    return {cleaned: candidates.length};
  });
}

function pdfRequireReadable_(payload, actor) {
  if (Number(settings_().phase) !== 4) requireActor_(actor, 'teacher', 'student');
  const work = workForRead_(String(payload.workId || ''), actor);
  if (payload.version != null && Number(payload.version) !== Number(work.version)) {
    fail_('PDF_CHANGED', '這件繪本的檔案已更新，請返回展覽館重新開啟。');
  }
  return work;
}

function pdfRead_(payload, actor) {
  const work = pdfRequireReadable_(payload, actor);
  if (!work.pdfId || work.uploadStatus !== 'ready') fail_('PDF_MISSING', '這件作品尚未有可閱讀的 PDF。');
  const total = Number(work.bytes);
  const start = Number(payload.start);
  const end = Number(payload.end);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
      end <= start || end > total || end - start > PDF_RANGE_BYTES_) {
    fail_('PDF_RANGE', 'PDF 讀取範圍錯誤，請重新開啟作品。');
  }
  return {data: Utilities.base64Encode(pdfRange_(work.pdfId, total, start, end)), start, end, total};
}

function pdfCover_(payload, actor) {
  const work = pdfRequireReadable_(payload, actor);
  if (!work.coverId) return {url: ''};
  try {
    const blob = DriveApp.getFileById(work.coverId).getBlob();
    const bytes = blob.getBytes();
    if (bytes.length <= PDF_COVER_BYTES_ && blob.getContentType() === 'image/jpeg') {
      return {url: 'data:image/jpeg;base64,' + Utilities.base64Encode(bytes)};
    }
  } catch (_) {
    // A missing stored image uses the built-in cover.
  }
  return {url: ''};
}

function pdfReplaceCover_(payload, actor) {
  requireActor_(actor, 'teacher');
  const work = workForManage_(String(payload.workId || ''), actor);
  if (Number(payload.version) !== Number(work.version)) {
    fail_('PDF_CHANGED', '這件繪本的檔案已更新，請重新開啟後再產生封面。');
  }
  const coverId = pdfWriteCover_(payload.cover, work.code + '.jpg');
  let previous;
  try {
    previous = locked_(function() {
      return pdfSetCoverOnWork_(work.id, coverId, Number(work.version), actor);
    });
  } catch (error) {
    pdfTrash_(coverId);
    throw error;
  }
  pdfTrash_(previous);
  return {updated: true};
}

function pdfStatus_(payload, actor) {
  requireActor_(actor, 'teacher');
  const work = workForManage_(String(payload.workId || ''), actor);
  const actual = work.pdfId && pdfFileMetadata_(work.pdfId);
  return {status: !actual ? 'missing' : actual.trashed ? 'trashed' :
    actual.mimeType !== 'application/pdf' || Number(actual.size) !== Number(work.bytes) ? 'mismatch' : 'ready'};
}
