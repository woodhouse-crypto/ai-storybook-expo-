const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createScenario, requestId, originalName, sampleReview, cover } = require('./scenario.cjs');
const { pdfFixture } = require('./fixtures.cjs');

function records(gas, sheetName) {
  const values = gas.workbook.getSheetByName(sheetName).getDataRange().getValues();
  const [header, ...rows] = values;
  return rows.map((row) => Object.fromEntries(header.map((field, index) => [field, row[index]])));
}

function score(scenario, token, workId, ratings, feedback = '', overrides = {}) {
  return scenario.call('saveReview', { workId, ratings, feedback, requestId: requestId(), ...overrides }, token);
}

test('database initialization, code redemption, role enforcement and session recovery', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher } = scenario;
  assert.equal(gas.workbook.getSpreadsheetTimeZone(), 'Asia/Taipei');
  for (const name of ['Settings', 'Students', 'Groups', 'Works', 'Creators', 'Reviews', 'TeacherScores', 'Summary']) {
    assert.equal(gas.workbook.getSheetByName(name).getFrozenRows(), 1);
  }

  const [reserved] = call('issueCodes', { seats: [{ className: '202', seat: '007' }] }, teacher).codes;
  const registration = { code: reserved.code, className: '202', seat: '7', name: '新來同學', groupName: '七號組' };
  deny('register', { ...registration, seat: '8' }, '', 'LOGIN');
  const student = call('register', registration);
  assert.ok(student.user.id);
  assert.equal(call('register', registration).user.id, student.user.id);
  assert.equal(records(gas, 'Students').length, 1);
  const [another] = call('issueCodes', { count: 1 }, teacher).codes;
  deny('register', { ...registration, code: another.code, seat: '0007' }, '', 'DUPLICATE');
  deny('register', { ...registration, name: '別人的姓名' }, '', 'LOGIN');
  deny('admin', {}, student.token, 'FORBIDDEN');
  deny('issueCodes', { count: 1 }, student.token, 'FORBIDDEN');
  deny('setSettings', { phase: 2 }, student.token, 'FORBIDDEN');
  deny('me', {}, student.token + 'x', 'AUTH');
  deny('login', { kind: 'student', code: '202-07-新來同學' }, '', 'LOGIN');
  const returned = call('login', { kind: 'student', code: reserved.code.toLowerCase() });
  assert.deepEqual(returned.user, student.user);
  const codeData = JSON.stringify(records(gas, 'Codes'));
  assert.ok(!codeData.includes(reserved.code), 'Only a hash is stored for individual codes');
  const [replacement] = call('issueCodes', { seats: [{ className: '202', seat: '7' }], rotate: true }, teacher).codes;
  deny('me', {}, returned.token, 'AUTH');
  assert.equal(call('login', { kind: 'student', code: replacement.code }).user.id, student.user.id);
});

test('three groups have different work counts, exact creator links, and a stable anonymous gallery', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const works = submitWorks();
  assert.deepEqual(classroom.map((group) => group.works.length), [3, 2, 1]);
  assert.equal(works.length, 6);
  assert.equal(records(gas, 'Creators').length, 11);
  assert.equal(records(gas, 'Works').length, 6);
  const codes = works.map(({ work }) => work.code);
  assert.equal(new Set(codes).size, 6);
  assert.ok(codes.every((code) => /^[A-Z][0-9]+$/.test(code)));
  const repeated = call('saveWork', works[0].payload, classroom[0].members[0].token);
  assert.equal((repeated.work || repeated).id, works[0].work.id);
  assert.equal(records(gas, 'Works').length, 6);
  assert.deepEqual([...gas.files.values()].filter((file) => !file.trashed && file.getMimeType() === 'application/pdf').map((file) => file.name).sort(),
    codes.map((code) => code + '.pdf').sort());

  const student = classroom[1].members[0];
  const guest = call('bootstrap');
  const gallery = call('me', {}, student.token);
  assert.deepEqual(gallery.works.map(({ code }) => code), call('me', {}, student.token).works.map(({ code }) => code));
  for (const response of [guest, gallery]) {
    assert.equal(response.works.length, 6);
    const data = JSON.stringify(response.works);
    for (const identity of [classroom[0].source.name, classroom[0].members[0].name, originalName]) assert.ok(!data.includes(identity));
    for (const item of response.works) {
      for (const forbiddenKey of ['groupId', 'creatorIds', 'creators', 'ownerId', 'originalName', 'pdfId', 'coverId', 'row']) {
        assert.ok(!(forbiddenKey in item), forbiddenKey + ' must not be returned in the gallery');
      }
    }
  }
  assert.ok(!JSON.stringify(call('roster', {}, student.token)).includes(classroom[0].members[0].name));
  deny('saveWork', { ...works[0].payload, requestId: requestId(), id: works[0].work.id }, student.token, 'FORBIDDEN');
  deny('saveReview', { workId: works[0].work.id, ratings: sampleReview.peer }, student.token, 'PHASE');
  call('setSettings', { phase: 2 }, teacher);
  for (const group of classroom) {
    for (const member of group.members) {
      assert.equal(call('me', {}, member.token).works.length, works.length);
    }
  }
});

test('student reviews require five scores, handle retries, and derive classification from creator membership', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const works = submitWorks();
  const student = classroom[0].members[0];
  const otherGroup = classroom[1].members[0];
  call('setSettings', { phase: 2 }, teacher);
  const firstId = works[0].work.id;
  const secondId = works[1].work.id;
  deny('saveReview', { workId: firstId, ratings: [5, 5, 5, 5] }, student.token);
  deny('saveReview', { workId: firstId, ratings: [5, 5, '5', 5, 6] }, student.token);
  const reviewRequest = requestId();
  const first = score(scenario, student.token, firstId, sampleReview.self, '', {
    requestId: reviewRequest, studentId: otherGroup.user.id, total: 0, type: 'peer',
  });
  assert.ok(first.progress);
  const repeated = score(scenario, student.token, firstId, sampleReview.self, '', { requestId: reviewRequest });
  assert.deepEqual(first.progress, repeated.progress);
  assert.equal(records(gas, 'Reviews').length, 1);
  let [self] = records(gas, 'Reviews');
  assert.equal(self.studentId, student.user.id);
  assert.equal(self.type, 'self');
  assert.equal(self.total, 89);
  assert.equal(self.feedback, '');
  score(scenario, student.token, secondId, sampleReview.peer, '<script>惡意文字</script>');
  score(scenario, otherGroup.token, firstId, sampleReview.peer, '=1+1');
  const raw = records(gas, 'Reviews');
  assert.equal(raw.find((review) => review.workId === secondId).type, 'peer', 'Being in the same group does not make this a self review');
  assert.equal(raw.find((review) => review.studentId === otherGroup.user.id).total, 60);
  assert.equal(gas.workbook.getSheetByName('Reviews').formulas.size, 0);
  assert.match(raw.find((review) => review.studentId === otherGroup.user.id).feedback, /^\u200b=1\+1$/);
  const loaded = call('getReview', { workId: firstId, studentId: otherGroup.user.id }, student.token);
  assert.equal(JSON.stringify(loaded).includes('=1+1'), false);
  const session = call('login', { kind: 'student', code: student.code });
  assert.deepEqual(call('me', {}, session.token).progress, call('me', {}, student.token).progress);
  const updated = score(scenario, student.token, firstId, [4, 4, 4, 4, 4], '更新回饋', { baseRevision: self.revision });
  [self] = records(gas, 'Reviews');
  assert.ok(updated.progress);
  assert.equal(self.total, 80);
  assert.equal(self.feedback, '更新回饋');
  assert.equal(records(gas, 'Reviews').length, 3);
  deny('saveReview', { workId: firstId, ratings: sampleReview.self, baseRevision: 1 }, student.token, 'CONFLICT');
  assert.equal(records(gas, 'Reviews')[0].total, 80);
  deny('saveWork', { ...works[0].payload, requestId: requestId(), id: firstId }, student.token, 'PHASE');
  call('setSettings', { phase: 3 }, teacher);
  deny('saveReview', { workId: firstId, ratings: sampleReview.self }, student.token, 'PHASE');
  assert.equal(records(gas, 'Reviews').length, 3);
});

test('PDF range reads use authentication, private storage, and bytes from the stored PDF', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const [{ work }] = submitWorks();
  const token = classroom[0].members[0].token;
  const raw = records(gas, 'Works')[0];
  assert.equal(raw.pages, 2);
  assert.equal(raw.originalName, originalName);
  const stored = gas.files.get(raw.pdfId);
  assert.equal(stored.getSharingAccess(), 'PRIVATE');
  const params = { workId: work.id, start: 0, end: raw.bytes, version: raw.version };
  deny('pdfRead', params);
  deny('pdfRead', { ...params, workId: raw.pdfId }, token);
  const data = call('pdfRead', params, token);
  assert.deepEqual(Buffer.from(data.data, 'base64'), pdfFixture());
  assert.equal(data.total, raw.bytes);
  assert.ok(!JSON.stringify(data).includes(originalName));
  assert.ok(!JSON.stringify(data).includes(raw.pdfId));
  call('setSettings', { phase: 4 }, teacher);
  const published = call('pdfRead', params);
  assert.deepEqual(published, data);
  call('setWorkStatus', { id: work.id, status: 'inactive', confirm: true }, teacher);
  deny('pdfRead', params);
  assert.equal(records(gas, 'Works')[0].status, 'inactive');
});

test('large PDF transfers resume safely after an interrupted chunk and reject invalid files', () => {
  const scenario = createScenario();
  const { gas, call, deny, enroll, classroom } = scenario;
  enroll();
  const { token } = classroom[0].members[0];
  const file = pdfFixture({ padding: 20 * 1024 * 1024 - 2048 });
  const uploadParams = { requestId: requestId(), size: file.length, pages: 2, originalName };
  const initial = call('pdfBegin', uploadParams, token);
  assert.equal(initial.offset, 0);
  const firstData = file.subarray(0, initial.chunkSize).toString('base64');
  gas.failNextDriveRequest(503, 'PUT');
  deny('pdfChunk', { uploadId: initial.uploadId, offset: 0, data: firstData }, token);
  const resumed = call('pdfBegin', uploadParams, token);
  assert.equal(resumed.uploadId, initial.uploadId);
  assert.equal(resumed.offset, 0);
  const result = scenario.upload(token, { buffer: file, requestId: uploadParams.requestId });
  assert.equal(result.bytes, file.length);
  assert.equal(records(gas, 'Works').length, 0, 'No gallery record is committed by upload alone');

  const invalid = Buffer.from('This file is not a PDF even with a .pdf extension. '.repeat(20));
  const bad = call('pdfBegin', { ...uploadParams, requestId: requestId(), size: invalid.length }, token);
  const response = scenario.rpc('pdfChunk', { uploadId: bad.uploadId, offset: 0, data: invalid.toString('base64') }, token);
  if (response.ok) deny('pdfFinish', { uploadId: bad.uploadId }, token);
  else assert.match(response.error.message, /PDF/i);
  deny('pdfBegin', { ...uploadParams, requestId: requestId(), size: 20 * 1024 * 1024 + 1 }, token);
  const truncated = pdfFixture().subarray(0, -35);
  const broken = call('pdfBegin', { ...uploadParams, requestId: requestId(), size: truncated.length }, token);
  call('pdfChunk', { uploadId: broken.uploadId, offset: 0, data: truncated.toString('base64') }, token);
  deny('pdfFinish', { uploadId: broken.uploadId }, token, 'PDF_INVALID');
  assert.ok(!gas.properties.has('PDF_UPLOAD_' + broken.uploadId));
  assert.ok([...gas.files.values()].find((file) => file.name === 'pending-' + broken.uploadId + '.pdf').isTrashed());
});

test('teacher statistics separate rubric results and confirm awards without exposing private scores', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const works = submitWorks();
  const [first, second] = works;
  const self = classroom[0].members[0];
  const reviewerA = classroom[1].members[0];
  const reviewerB = classroom[2].members[0];
  call('setSettings', { phase: 2, minimumPeer: 2 }, teacher);
  score(scenario, self.token, first.work.id, sampleReview.self);
  score(scenario, reviewerA.token, first.work.id, sampleReview.peer, '很喜歡故事的結尾。');
  score(scenario, reviewerB.token, first.work.id, [2, 3, 4, 5, 4]);
  score(scenario, reviewerA.token, second.work.id, [5, 5, 5, 5, 5]);
  for (const entry of works.slice(2)) score(scenario, reviewerA.token, entry.work.id, [3, 3, 3, 3, 3]);

  let dashboard = call('admin', {}, teacher);
  assert.deepEqual(dashboard.counts, {
    groups: 3, students: 7, works: 6, self: 2, peer: 6, reviews: 8, expected: 42,
    percent: 19.05, completedStudents: 1, incompleteStudents: 6,
  });
  assert.equal(dashboard.students.find(({ id }) => id === reviewerA.user.id).remaining, 0);
  assert.equal(dashboard.students.find(({ id }) => id === self.user.id).missing.length, 5);
  assert.ok(dashboard.students.find(({ id }) => id === reviewerA.user.id).lastReviewedAt);

  let stats = dashboard.works.find(({ id }) => id === first.work.id);
  assert.deepEqual(stats.self, { count: 1, average: 89, criteria: sampleReview.self });
  assert.deepEqual(stats.peer, { count: 2, average: 63, criteria: [3, 3, 3, 3, 4.5] });
  assert.equal(stats.weightedScore, null);
  assert.equal(dashboard.works.find(({ id }) => id === second.work.id).self.average, null);
  assert.deepEqual(stats.feedback, [{ text: '很喜歡故事的結尾。', type: 'peer' }]);
  assert.equal(dashboard.awards[0].winners[0].id, first.work.id, 'One perfect peer review remains below the eligibility threshold');
  deny('publishAwards', { keys: ['overall'] }, teacher, 'PHASE');
  deny('setSettings', { weights: { teacher: 70, peer: 70, self: 0 } }, teacher, 'FIELD');

  call('setSettings', { phase: 3 }, teacher);
  const teacherScore = call('saveTeacherScore', { workId: first.work.id, ratings: sampleReview.teacher }, teacher);
  assert.equal(teacherScore.total, 88);
  dashboard = call('admin', {}, teacher);
  stats = dashboard.works.find(({ id }) => id === first.work.id);
  assert.ok(Math.abs(stats.weightedScore - 83.1) < 1e-9);
  call('setSettings', { weights: { teacher: 50, peer: 30, self: 20 }, gradeStrategy: 'highest' }, teacher);
  dashboard = call('admin', {}, teacher);
  stats = dashboard.works.find(({ id }) => id === first.work.id);
  assert.ok(Math.abs(stats.weightedScore - 80.7) < 1e-9);
  const grade = dashboard.grades.find(({ studentId }) => studentId === self.user.id);
  assert.deepEqual(grade.works.map(({ score }) => score), [80.7, null]);
  assert.equal(grade.score, null);
  call('refreshSummary', {}, teacher);
  assert.ok(records(gas, 'Summary').some((item) => item.category === '作品' && item.id === first.work.code));

  call('publishAwards', { keys: ['overall'], revealCreators: false }, teacher);
  assert.deepEqual(call('bootstrap').awards, []);
  call('setSettings', { phase: 4 }, teacher);
  let published = call('bootstrap').awards;
  assert.equal(published.length, 1);
  assert.equal(published[0].winners[0].peerCount, 2);
  assert.equal(published[0].winners[0].average, 63);
  assert.equal(published[0].winners[0].creators, undefined);
  call('publishAwards', { keys: ['overall'], revealCreators: true }, teacher);
  published = call('bootstrap').awards;
  assert.deepEqual(published[0].winners[0].creators.map((creator) => Object.keys(creator)), [['name'], ['name']]);
});

test('teacher PDF replacement requires confirmation and updates page, cover and creator projections', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const [{ work, payload }] = submitWorks();
  const original = records(gas, 'Works')[0];
  const member = classroom[0].members[0];
  call('setSettings', { phase: 2 }, teacher);
  score(scenario, member.token, work.id, sampleReview.self);
  const stat = call('pdfStatus', { workId: work.id }, teacher);
  assert.equal(stat.status, 'ready');

  const request = requestId();
  const newer = scenario.upload(teacher, { requestId: request, workId: work.id, pages: [[780, 520]], cover });
  const changes = { ...payload, id: work.id, groupId: classroom[0].group.id, requestId: request,
    creatorIds: [classroom[0].members[1].user.id], pdfReceipt: newer.uploadId };
  deny('saveWork', changes, teacher, 'CONFIRM');
  const result = call('saveWork', { ...changes, confirm: true }, teacher);
  const replaced = records(gas, 'Works')[0];
  assert.equal(result.version, original.version + 1);
  assert.equal(replaced.pages, 1);
  assert.ok(replaced.coverId);
  assert.equal(gas.files.get(replaced.coverId).name, work.code + '.jpg');
  assert.equal(gas.files.get(original.pdfId).isTrashed(), true);
  assert.equal(records(gas, 'Reviews')[0].type, 'peer');
  assert.equal(call('admin', {}, teacher).works.find(({ id }) => id === work.id).self.count, 0);
  deny('pdfRead', { workId: work.id, start: 0, end: original.bytes, version: original.version }, member.token, 'PDF_CHANGED');
  const newCover = call('pdfCover', { workId: work.id, version: result.version }, member.token);
  assert.match(newCover.url, /^data:image\/jpeg;base64,/);
  call('pdfReplaceCover', { workId: work.id, version: result.version, cover }, teacher);
  assert.equal(gas.files.get(replaced.coverId).isTrashed(), true);
  assert.notEqual(records(gas, 'Works')[0].coverId, replaced.coverId);
});

test('anonymous UTF-8 CSV exports neutralize formulas and abandoned uploads preserve formal data', () => {
  const scenario = createScenario();
  const { gas, call, deny, teacher, enroll, submitWorks, classroom } = scenario;
  enroll();
  const [{ work }] = submitWorks();
  const student = classroom[1].members[0];
  const pending = scenario.upload(student.token);
  const files = [...gas.files.values()].filter((file) => file.getMimeType() === 'application/pdf');
  const pendingFile = files.find((file) => file.name === 'pending-' + pending.uploadId + '.pdf');
  assert.ok(pendingFile);
  deny('pdfAbort', { uploadId: pending.uploadId }, classroom[0].members[0].token, 'FORBIDDEN');
  call('pdfAbort', { uploadId: pending.uploadId }, student.token);
  assert.equal(pendingFile.isTrashed(), true);
  assert.equal(files.filter((file) => !file.isTrashed()).length, 6);
  assert.equal(records(gas, 'Works').length, 6);
  assert.equal(records(gas, 'Settings').length, 1);
  call('setSettings', { phase: 2 }, teacher);
  score(scenario, student.token, work.id, sampleReview.peer, '=1+1');
  score(scenario, classroom[0].members[0].token, work.id, sampleReview.self, '我喜歡「故事」。\n下一行 "引號"');
  deny('exportData', { kind: 'reviews' }, student.token, 'FORBIDDEN');
  const { csv } = call('exportData', { kind: 'feedback' }, teacher);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('我喜歡「故事」。\n下一行 ""引號""'));
  assert.ok(!csv.includes(student.name));
  assert.ok(!csv.includes(classroom[0].members[0].name));
  const reviewData = call('exportData', { kind: 'reviews' }, teacher);
  assert.ok(reviewData.csv.includes(student.name));
});
