function isExhibited_(work) {
  return work.status === 'active' && work.uploadStatus === 'ready' && Boolean(work.pdfId);
}

function creatorIds_(work) {
  return JSON.parse(work.creatorIds || '[]');
}

function galleryWork_(work, completed) {
  const { id, code, title, topic, audience, pages, bytes, version } = work;
  return { id, code, title, topic, audience, pages, bytes, version, hasCover: Boolean(work.coverId), completed: Boolean(completed) };
}

function editableWork_(work) {
  const { groupId, status, uploadStatus, createdAt, updatedAt } = work;
  return { ...galleryWork_(work, false), groupId, creatorIds: creatorIds_(work), status, uploadStatus, createdAt, updatedAt };
}

function workForRead_(id, actor) {
  const work = tables_('Works').Works.find(item => item.id === id);
  if (!work || !work.pdfId || !(isExhibited_(work) || actor.role === 'teacher')) {
    fail_('NOT_FOUND', '此作品目前已停止展示。');
  }
  return work;
}

function workForManage_(id, actor) {
  requireActor_(actor, 'student', 'teacher');
  const work = tables_('Works').Works.find(item => item.id === id);
  if (!work) fail_('NOT_FOUND', '找不到這件作品。');
  if (actor.role === 'student') {
    if (settings_().phase !== 1) fail_('PHASE', '目前尚未開放作品登錄。');
    if (work.ownerId !== actor.id || work.groupId !== actor.groupId || work.status !== 'active') {
      fail_('FORBIDDEN', '您沒有修改這件作品的權限。');
    }
  }
  return work;
}

function pdfSetCoverOnWork_(id, coverId, expectedVersion, actor) {
  requireActor_(actor, 'teacher');
  const work = workForManage_(id, actor);
  if (Number(work.version) !== Number(expectedVersion)) {
    fail_('CONFLICT', 'PDF 已變更，請重新產生目前版本的封面。');
  }
  writeRow_('Works', { ...work, coverId, updatedAt: now_() });
  SpreadsheetApp.flush();
  return work.coverId;
}

function phaseReview_(phase) {
  if (phase === 1) fail_('PHASE', '目前尚未開放評量。');
  if (phase !== 2) fail_('PHASE', '評量已截止。');
}

function ownWorks_(actor, works) {
  return works.filter(work => work.ownerId === actor.id && work.groupId === actor.groupId && work.status !== 'removed');
}

function roster_(actor) {
  requireActor_(actor, 'student');
  const { Groups, Students, Works } = tables_('Groups', 'Students', 'Works');
  const group = Groups.find(group => group.id === actor.groupId);
  if (!group) fail_('NOT_FOUND', '找不到你的組別資料，請聯絡授課教師。');
  return {
    group: groupView_(group),
    members: Students.filter(student => student.groupId === actor.groupId).map(personView_),
    works: ownWorks_(actor, Works).map(editableWork_),
  };
}

function requestId_(value, optional) {
  if (!value && optional) return '';
  if (typeof value !== 'string' || !/^[\w-]{8,128}$/.test(value)) {
    fail_('FIELD', '無法識別這次送出，請重新整理後重試。');
  }
  return value;
}

function workCode_(works) {
  const occupied = new Set(works.map(work => work.code));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 50; attempt++) {
    const bytes = Utilities.getUuid().replace(/-/g, '');
    const leading = letters[parseInt(bytes.slice(0, 4), 16) % 26];
    const second = letters[parseInt(bytes.slice(4, 8), 16) % 26];
    const number = parseInt(bytes.slice(20, 28), 16);
    const code = attempt < 20 ? leading + String(number % 100).padStart(2, '0') :
      leading + second + String(number % 1000).padStart(3, '0');
    if (!occupied.has(code)) return code;
  }
  fail_('SERVER', '暫時無法配置作品編號，請重新送出。');
}

function saveWork_(input, actor) {
  requireActor_(actor, 'student', 'teacher');
  const { Works, Groups, Students, Reviews } = tables_('Works', 'Groups', 'Students', 'Reviews');
  const requestId = requestId_(input.requestId, false);
  const old = input.id ? Works.find(work => work.id === input.id) : null;
  if (input.id && !old) fail_('NOT_FOUND', '找不到這件作品。');
  if (old && actor.role === 'student' && (old.ownerId !== actor.id || old.groupId !== actor.groupId || old.status !== 'active')) {
    fail_('FORBIDDEN', '您沒有修改這件作品的權限。');
  }
  const retried = old && old.requestId === requestId ? old :
    !old && Works.find(work => work.requestId === requestId && work.ownerId === actor.id);
  if (retried) {
    syncCreatorProjection_(Works);
    syncReviewType_(Reviews, retried);
    return editableWork_(retried);
  }
  const settings = settings_();
  if (actor.role === 'student' && settings.phase !== 1) fail_('PHASE', '目前尚未開放作品登錄。');
  if (actor.role === 'teacher' && settings.phase !== 1 && !old && input.confirm !== true) {
    fail_('CONFIRM', '新增作品會改變全班的評量任務。請確認後再儲存。');
  }
  if (old && input.pdfReceipt && Reviews.some(review => review.workId === old.id) && input.confirm !== true) {
    fail_('CONFIRM', '這件作品已有評量。更換 PDF 後仍會保留原評量，請確認後再儲存。');
  }
  const groupId = actor.role === 'student' ? actor.groupId : input.groupId;
  if (!Groups.some(group => group.id === groupId && group.status === 'active')) {
    fail_('FIELD', '請選擇有效的組別。');
  }
  const creatorIds = Array.isArray(input.creatorIds) ? [...new Set(input.creatorIds)] : [];
  const groupMembers = new Set(Students.filter(student => student.groupId === groupId).map(student => student.id));
  if (!creatorIds.length || !creatorIds.every(id => groupMembers.has(id))) {
    fail_('FIELD', '請勾選至少一位同組的實際創作者。');
  }
  const timestamp = now_();
  const work = {
    ...old,
    id: old ? old.id : Utilities.getUuid(),
    code: old ? old.code : workCode_(Works),
    title: plain_(input.title, '繪本名稱', 100),
    groupId,
    topic: plain_(input.topic, '數位素養主題', 64),
    audience: plain_(input.audience, '預計閱讀對象', 64),
    ownerId: old ? old.ownerId : actor.id,
    creatorIds: JSON.stringify(creatorIds),
    status: old ? old.status : 'active',
    requestId,
    createdAt: old ? old.createdAt : timestamp,
    updatedAt: timestamp,
  };
  if (input.pdfReceipt) {
    if (typeof pdfClaim_ !== 'function') fail_('SETUP', 'PDF 上傳模組尚未啟用，請聯絡授課教師。');
    Object.assign(work, pdfClaim_(input.pdfReceipt, actor, work));
    work.version = old ? Number(old.version) + 1 : 1;
  }
  if (!work.pdfId || work.uploadStatus !== 'ready') fail_('FIELD', '請先完成 PDF 繪本上傳。');
  writeRow_('Works', work);
  SpreadsheetApp.flush();
  const updatedWorks = old ? Works.map(item => item.id === work.id ? work : item) : [...Works, work];
  syncCreatorProjection_(updatedWorks);
  syncReviewType_(Reviews, work);
  SpreadsheetApp.flush();
  if (input.pdfReceipt) finishPdfReceipt_(input.pdfReceipt, old);
  return editableWork_(work);
}

function finishPdfReceipt_(receipt, oldWork) {
  if (typeof pdfCommit_ !== 'function') return;
  try {
    pdfCommit_(receipt, oldWork);
  } catch (error) {
    console.error('PDF receipt cleanup failed', error && error.message);
  }
}

function syncCreatorProjection_(works) {
  replaceRows_('Creators', works.flatMap(work => creatorIds_(work).map(studentId => ({ workId: work.id, studentId }))));
}

function syncReviewType_(reviews, work) {
  const creators = new Set(creatorIds_(work));
  const changed = reviews.some(review => review.workId === work.id &&
    review.type !== (creators.has(review.studentId) ? 'self' : 'peer'));
  if (!changed) return;
  replaceRows_('Reviews', reviews.map(review => review.workId === work.id ?
    { ...review, type: creators.has(review.studentId) ? 'self' : 'peer' } : review));
}

function setWorkStatus_(input) {
  const work = tables_('Works').Works.find(item => item.id === input.id);
  if (!work) fail_('NOT_FOUND', '找不到這件作品。');
  if (!['active', 'inactive', 'removed'].includes(input.status)) fail_('FIELD', '請選擇有效的作品狀態。');
  if (work.status === input.status) return editableWork_(work);
  if (settings_().phase !== 1 && input.confirm !== true) {
    fail_('CONFIRM', '變更正式展出清單會影響所有學生的評量進度。請確認後再儲存。');
  }
  const updated = { ...work, status: input.status, updatedAt: now_() };
  writeRow_('Works', updated);
  return editableWork_(updated);
}

function stableOrder_(works, key) {
  const ranked = works.map(work => ({
    work,
    key: Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key + ':' + work.id)),
  }));
  ranked.sort((a, b) => a.key < b.key ? -1 : a.key === b.key ? 0 : 1);
  return ranked.map(item => item.work);
}

function progressFor_(works, reviews) {
  const completed = new Set(reviews.map(review => review.workId));
  const missing = works.filter(work => !completed.has(work.id)).map(work => galleryWork_(work, false));
  return {
    total: works.length,
    completed: works.length - missing.length,
    remaining: missing.length,
    percent: works.length ? Math.round((works.length - missing.length) * 100 / works.length) : 0,
    missing,
  };
}

function publicAwards_(settings) {
  const publication = settings.publication || BOOKSHELF_DEFAULTS_.publication;
  if (settings.phase !== 4 || !publication.id || !publication.keys.length) return [];
  const rows = tables_('PublishedAwards').PublishedAwards.filter(row => row.publicationId === publication.id);
  return BOOKSHELF_AWARDS_.filter(([key]) => publication.keys.includes(key)).map(([key, label]) => ({
    key, label,
    winners: rows.filter(row => row.key === key).map(row => {
      const { workId: id, code, title, average, peerCount } = row;
      const winner = { id, code, title, average, peerCount };
      if (publication.revealCreators) winner.creators = JSON.parse(row.creatorNames).map(name => ({ name }));
      return winner;
    }),
  }));
}

function exhibition_(actor) {
  const settings = settings_();
  const active = stableOrder_(tables_('Works').Works.filter(isExhibited_), actor.id || 'public');
  const reviews = actor.role === 'student' ? reviewLinks_(actor.id) : [];
  const complete = new Set(reviews.map(review => review.workId));
  return {
    user: userView_(actor),
    settings: publicSettings_(settings),
    works: active.map(work => galleryWork_(work, complete.has(work.id))),
    awards: publicAwards_(settings),
    progress: actor.role === 'student' ? progressFor_(active, reviews) : null,
  };
}

function ratings_(input) {
  if (!Array.isArray(input) || input.length !== BOOKSHELF_CRITERIA_.length ||
      !input.every(level => Number.isInteger(level) && level >= 1 && level <= 5)) {
    fail_('FIELD', '請完成所有必填評分，每項須選擇 1 至 5 級。');
  }
  return input;
}

function rowRatings_(row) {
  return BOOKSHELF_CRITERIA_.map(key => Number(row[key]));
}

function ratingsColumns_(ratings) {
  return Object.fromEntries(BOOKSHELF_CRITERIA_.map((key, index) => [key, ratings[index]]));
}

function weightedRating_(ratings, rubric) {
  return ratings.reduce((sum, level, index) => sum + level * rubric[index].weight, 0) / 5;
}

function reviewView_(review) {
  return { ratings: rowRatings_(review), feedback: String(review.feedback || ''), revision: review.revision };
}

function getReview_(input, actor) {
  requireActor_(actor, 'student');
  if (!tables_('Works').Works.some(work => work.id === input.workId && isExhibited_(work))) {
    fail_('NOT_FOUND', '此作品目前已停止展示。');
  }
  const match = fullReview_(reviewLinks_(actor.id).find(review => review.workId === input.workId));
  return match ? reviewView_(match) : null;
}

function saveReview_(input, actor) {
  requireActor_(actor, 'student');
  const settings = settings_();
  const levels = ratings_(input.ratings);
  const feedback = plain_(input.feedback, '給作者的建議', 1600, true, true);
  const requestId = requestId_(input.requestId, true);
  const exhibit = tables_('Works').Works.filter(isExhibited_);
  const work = exhibit.find(item => item.id === input.workId);
  if (!work) fail_('NOT_FOUND', '此作品目前已停止展示。');
  const personal = reviewLinks_(actor.id);
  const previous = fullReview_(personal.find(review => review.workId === work.id));
  const progress = reviews => progressFor_(stableOrder_(exhibit, actor.id), reviews);
  if (requestId && previous && previous.requestId === requestId) {
    return { review: reviewView_(previous), progress: progress(personal) };
  }
  phaseReview_(settings.phase);
  if (input.baseRevision != null && (!Number.isInteger(input.baseRevision) ||
      input.baseRevision !== (previous ? Number(previous.revision) : 0))) {
    fail_('CONFLICT', '這筆評量已在其他畫面更新。請重新開啟作品，確認後再送出。');
  }
  const timestamp = now_();
  const record = {
    ...previous,
    id: previous ? previous.id : Utilities.getUuid(),
    studentId: actor.id,
    workId: work.id,
    type: creatorIds_(work).includes(actor.id) ? 'self' : 'peer',
    ...ratingsColumns_(levels),
    total: weightedRating_(levels, settings.rubric),
    feedback,
    revision: previous ? Number(previous.revision) + 1 : 1,
    requestId,
    createdAt: previous ? previous.createdAt : timestamp,
    updatedAt: timestamp,
  };
  writeRow_('Reviews', record);
  const updated = personal.filter(review => review.workId !== work.id).concat(record);
  return { review: reviewView_(record), progress: progress(updated) };
}

function saveTeacherScore_(input) {
  const settings = settings_();
  if (!tables_('Works').Works.some(work => work.id === input.workId)) fail_('NOT_FOUND', '找不到這件作品。');
  const previous = tables_('TeacherScores').TeacherScores.find(score => score.workId === input.workId);
  const levels = ratings_(input.ratings);
  const feedback = plain_(input.feedback, '教師意見', 1600, true, true);
  const total = weightedRating_(levels, settings.rubric);
  const updatedAt = now_();
  writeRow_('TeacherScores', {
    ...previous, workId: input.workId, ...ratingsColumns_(levels), total, feedback, updatedAt,
  });
  return { ratings: levels, total, feedback, updatedAt };
}
