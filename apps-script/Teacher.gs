function integerSetting_(value, lower, upper, label) {
  if (!Number.isInteger(value) || value < lower || value > upper) {
    fail_('FIELD', '請將' + label + '設定為 ' + lower + ' 至 ' + upper + ' 的整數。');
  }
  return value;
}

function weightsTotal_(weights) {
  const values = Object.values(weights);
  if (!values.every(value => Number.isInteger(value) && value >= 0 && value <= 100) ||
      values.reduce((sum, value) => sum + value, 0) !== 100) {
    fail_('FIELD', '各項權重須為非負整數，並合計為 100%。');
  }
}

function setSettings_(input) {
  const current = settings_();
  const next = { ...current };
  const textFields = {
    school: ['學校名稱', 64], course: ['課程名稱', 64], title: ['活動名稱', 100],
    teacher: ['教師名稱', 50], subtitle: ['副標題', 140], workType: ['作品類型', 24],
  };
  Object.entries(textFields).forEach(([key, [label, maximum]]) => {
    if (input[key] !== undefined) next[key] = plain_(input[key], label, maximum, key === 'subtitle');
  });
  if (input.phase !== undefined) next.phase = integerSetting_(input.phase, 1, 4, '活動階段');
  if (input.minimumPeer !== undefined) next.minimumPeer = integerSetting_(input.minimumPeer, 1, 1000, '最低有效互評份數');
  if (input.pdfMaxMb !== undefined) next.pdfMaxMb = integerSetting_(input.pdfMaxMb, 1, 50, 'PDF 大小上限');
  if (input.gradeStrategy !== undefined) {
    if (!['average', 'highest', 'lowest'].includes(input.gradeStrategy)) fail_('FIELD', '請選擇有效的個人成績計算方式。');
    next.gradeStrategy = input.gradeStrategy;
  }
  if (input.weights !== undefined) {
    const { teacher, peer, self } = input.weights || {};
    next.weights = { teacher, peer, self };
    weightsTotal_(next.weights);
  }
  if (input.rubric !== undefined) {
    if (!Array.isArray(input.rubric) || input.rubric.length !== BOOKSHELF_CRITERIA_.length) {
      fail_('FIELD', '評分規準須包含五項。');
    }
    next.rubric = input.rubric.map(item => ({
      name: plain_(item && item.name, '規準名稱', 40),
      description: plain_(item && item.description, '規準說明', 250),
      weight: item && item.weight,
    }));
    weightsTotal_(next.rubric.map(item => item.weight));
  }
  if (current.phase >= 3 && next.phase < 3) next.publication = { ...BOOKSHELF_DEFAULTS_.publication };
  const rubricChanged = current.rubric.some((item, index) => item.weight !== next.rubric[index].weight);
  if (rubricChanged) {
    const data = tables_('Reviews', 'TeacherScores');
    ['Reviews', 'TeacherScores'].forEach(name => {
      replaceRows_(name, data[name].map(row => ({ ...row, total: weightedRating_(rowRatings_(row), next.rubric) })));
    });
  }
  writeSettings_(next);
  if (next.phase === 3 && current.phase !== 3) {
    refreshSummary_();
  }
  return next;
}

function roundScore_(value) {
  return value == null ? null : Math.round((value + Number.EPSILON) * 100) / 100;
}

function average_(numbers) {
  return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
}

function reviewStats_(reviews, rubric) {
  const levels = reviews.map(rowRatings_);
  return {
    count: reviews.length,
    average: average_(levels.map(ratings => weightedRating_(ratings, rubric))),
    criteria: BOOKSHELF_CRITERIA_.map((_, index) => average_(levels.map(ratings => ratings[index]))),
  };
}

function workStatistics_(work, reviews, score, rubric, weights) {
  const creators = new Set(creatorIds_(work));
  const selfReviews = [];
  const peerReviews = [];
  const feedback = [];
  reviews.forEach(review => {
    const isSelf = creators.has(review.studentId);
    if (isSelf) selfReviews.push(review);
    else peerReviews.push(review);
    if (review.feedback) feedback.push({ text: String(review.feedback), type: isSelf ? 'self' : 'peer' });
  });
  const self = reviewStats_(selfReviews, rubric);
  const peer = reviewStats_(peerReviews, rubric);
  const ratings = score ? rowRatings_(score) : null;
  const teacherScore = score ? {
    ratings, feedback: String(score.feedback || ''), updatedAt: score.updatedAt, total: weightedRating_(ratings, rubric),
  } : null;
  const components = [
    [weights.teacher, teacherScore ? teacherScore.total : null],
    [weights.peer, peer.average],
    [weights.self, self.average],
  ];
  const weightedScore = components.some(([weight, value]) => weight > 0 && value === null) ?
    null : components.reduce((sum, [weight, value]) => sum + weight * (value ?? 0), 0) / 100;
  return { self, peer, teacherScore, weightedScore, feedback, reviewCount: reviews.length };
}

function groupBy_(rows, key) {
  const grouped = new Map();
  rows.forEach(row => {
    const bucket = grouped.get(row[key]) || [];
    bucket.push(row);
    grouped.set(row[key], bucket);
  });
  return grouped;
}

function teacherSnapshot_() {
  const settings = settings_();
  const { Groups, Students, Works, Reviews, TeacherScores } = tables_('Groups', 'Students', 'Works', 'Reviews', 'TeacherScores');
  const students = new Map(Students.map(student => [student.id, student]));
  const groups = new Map(Groups.map(group => [group.id, group]));
  const teacherScores = new Map(TeacherScores.map(item => [item.workId, item]));
  const reviewsByWork = groupBy_(Reviews.filter(review => students.has(review.studentId)), 'workId');
  const works = Works.map(work => ({
    ...editableWork_(work),
    groupName: groups.get(work.groupId)?.name || '',
    ownerId: work.ownerId,
    uploader: work.ownerId === 'teacher' ? null : (students.has(work.ownerId) ? personView_(students.get(work.ownerId)) : null),
    creators: creatorIds_(work).map(id => students.get(id)).filter(Boolean).map(personView_),
    pdfId: work.pdfId,
    coverId: work.coverId,
    originalName: work.originalName,
    ...workStatistics_(work, reviewsByWork.get(work.id) || [], teacherScores.get(work.id), settings.rubric, settings.weights),
  }));
  const exhibitedWorks = Works.filter(isExhibited_);
  const exhibitedIds = new Set(exhibitedWorks.map(work => work.id));
  const active = works.filter(work => exhibitedIds.has(work.id));
  const reviewsByStudent = groupBy_(Reviews.filter(review => exhibitedIds.has(review.workId)), 'studentId');
  const studentReports = Students.map(student => {
    const reviews = reviewsByStudent.get(student.id) || [];
    const progress = progressFor_(exhibitedWorks, reviews);
    const recent = reviews.reduce((latest, review) => review.updatedAt > latest ? review.updatedAt : latest, '');
    return {
      ...personView_(student),
      ...progress,
      groupName: groups.get(student.groupId)?.name || '',
      lastReviewedAt: recent,
    };
  }).sort((a, b) => a.className.localeCompare(b.className, 'zh-Hant', { numeric: true }) ||
    a.seat.localeCompare(b.seat, 'zh-Hant', { numeric: true }));
  const self = active.reduce((sum, work) => sum + work.self.count, 0);
  const peer = active.reduce((sum, work) => sum + work.peer.count, 0);
  const expected = Students.length * active.length;
  const completedStudents = active.length ? studentReports.filter(student => student.remaining === 0).length : 0;
  const counts = {
    groups: Groups.filter(group => group.status === 'active').length,
    students: Students.length,
    works: active.length,
    self,
    peer,
    reviews: self + peer,
    expected,
    percent: expected ? roundScore_((self + peer) * 100 / expected) : 0,
    completedStudents,
    incompleteStudents: Students.length - completedStudents,
  };
  const awards = awardResults_(active, settings.minimumPeer);
  const grades = studentReports.map(student => personalGrade_(student, active, settings.gradeStrategy));
  return { settings, counts, students: studentReports, groups: Groups.map(groupView_), works, awards, grades, reviews: Reviews };
}

function awardResults_(works, minimum) {
  const eligible = works.filter(work => work.peer.count >= minimum);
  return BOOKSHELF_AWARDS_.map(([key, label], offset) => {
    const ranked = eligible.map(work => ({
      work, score: offset === 0 ? work.peer.average : work.peer.criteria[offset - 1],
    }));
    const best = Math.max(...ranked.map(entry => entry.score));
    const winners = ranked.filter(entry => Math.abs(entry.score - best) < 1e-9).map(({ work, score }) => ({
      id: work.id, code: work.code, title: work.title, average: roundScore_(score), peerCount: work.peer.count,
      creators: work.creators,
    })).sort((a, b) => a.code.localeCompare(b.code));
    return { key, label, winners };
  });
}

function personalGrade_(student, works, strategy) {
  const joined = works.filter(work => work.creatorIds.includes(student.id));
  const scores = joined.map(work => work.weightedScore);
  const complete = scores.length > 0 && scores.every(score => score !== null);
  let score = null;
  if (complete) {
    if (strategy === 'highest') score = Math.max(...scores);
    else if (strategy === 'lowest') score = Math.min(...scores);
    else score = average_(scores);
  }
  const { id: studentId, className, seat, name, groupName } = student;
  return {
    studentId, className, seat, name, groupName, complete, score: roundScore_(score),
    works: joined.map(work => ({ id: work.id, code: work.code, title: work.title, score: roundScore_(work.weightedScore) })),
  };
}

function teacherData_(actor) {
  requireActor_(actor, 'teacher');
  const { reviews, ...report } = teacherSnapshot_();
  const publication = report.settings.publication;
  const published = publication.id ? tables_('PublishedAwards').PublishedAwards
    .filter(row => row.publicationId === publication.id) : [];
  publication.winnerIds = Object.fromEntries([...groupBy_(published, 'key')]
    .map(([key, rows]) => [key, rows.map(row => row.workId)]));
  const parent = PropertiesService.getScriptProperties().getProperty('DRIVE_PARENT_ID');
  return {
    ...report,
    spreadsheetUrl: db_().getUrl(),
    driveFolderUrl: parent ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(parent) : '',
  };
}

function publishAwards_(input) {
  const { settings, awards } = teacherSnapshot_();
  if (settings.phase < 3) fail_('PHASE', '請在評量結算後確認獎項。');
  if (!Array.isArray(input.keys) || !input.keys.every(key => BOOKSHELF_AWARDS_.some(award => award[0] === key))) {
    fail_('FIELD', '請選擇有效的獎項。');
  }
  const keys = [...new Set(input.keys)];
  const selected = awards.filter(award => keys.includes(award.key) && award.winners.length).map(award => {
    const requested = input.winnerIds && input.winnerIds[award.key];
    if (requested === undefined) return award;
    if (!Array.isArray(requested) || !requested.length || !requested.every(id => award.winners.some(winner => winner.id === id))) {
      fail_('FIELD', '請選擇符合本獎項門檻且並列最高分的作品。');
    }
    return { ...award, winners: award.winners.filter(winner => requested.includes(winner.id)) };
  });
  if (selected.length !== keys.length) fail_('FIELD', '勾選的獎項缺少符合門檻的互評資料。');
  const publication = { id: Utilities.getUuid(), keys, revealCreators: input.revealCreators === true };
  appendRows_('PublishedAwards', selected.flatMap(award => award.winners.map(winner => ({
    publicationId: publication.id, key: award.key, workId: winner.id, code: winner.code,
    title: winner.title, average: winner.average, peerCount: winner.peerCount,
    creatorNames: JSON.stringify(publication.revealCreators ? winner.creators.map(creator => creator.name) : []),
  }))));
  SpreadsheetApp.flush();
  writeSettings_({ ...settings, publication });
  return { awards: publicAwards_({ ...settings, publication }) };
}

function workLabel_(work) {
  return work.code + ' ' + work.title;
}

function refreshSummary_() {
  const { works, awards, grades } = teacherSnapshot_();
  const summary = [];
  works.forEach(work => summary.push({
    category: '作品', id: work.code, title: work.title, creators: work.creators.map(item => item.name).join('、'),
    teacher: work.teacherScore?.total, selfAverage: roundScore_(work.self.average), selfCount: work.self.count,
    peerAverage: roundScore_(work.peer.average), peerCount: work.peer.count, weightedScore: roundScore_(work.weightedScore),
    details: '自評五項：' + work.self.criteria.map(roundScore_).join('／') +
      '；互評五項：' + work.peer.criteria.map(roundScore_).join('／'),
  }));
  awards.forEach(award => award.winners.forEach(work => summary.push({
    category: '獎項（計算候選）', id: work.code, title: award.label, creators: work.creators.map(item => item.name).join('、'),
    peerAverage: work.average, peerCount: work.peerCount, details: work.title,
  })));
  grades.forEach(grade => summary.push({
    category: '個人成績', id: grade.studentId, title: grade.className + ' ' + grade.seat + ' ' + grade.name,
    weightedScore: grade.score, details: grade.works.map(work => workLabel_(work) + ' ' + (work.score ?? '未結算')).join('、'),
  }));
  replaceRows_('Summary', summary);
  return { rows: summary.length, updatedAt: now_() };
}

function csvCell_(value) {
  const raw = value == null ? '' : String(value);
  const safe = typeof value === 'string' && /^(?:[\s\u200b]*[=+\-@]|[\t\r\n])/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function exportData_(input) {
  const { settings, students, works, reviews, grades } = teacherSnapshot_();
  const studentMap = new Map(students.map(student => [student.id, student]));
  const workMap = new Map(works.map(work => [work.id, work]));
  let label;
  let header;
  let data;
  switch (input.kind) {
    case 'students':
      label = '學生進度';
      header = ['學生識別碼', '班級', '座號', '姓名', '組別', '已完成', '未完成', '完成百分比', '未評量作品', '最近評量時間'];
      data = students.map(student => [
        student.id, student.className, student.seat, student.name, student.groupName, student.completed,
        student.remaining, student.percent, student.missing.map(workLabel_).join('、'), student.lastReviewedAt,
      ]);
      break;
    case 'works':
      label = '作品資料';
      header = ['作品編號', '繪本名稱', '組別', '上傳者', '創作者', '主題', '閱讀對象', 'PDF 頁數', '檔案位元組', 'PDF 原始名稱',
        'PDF Drive 識別碼', '封面 Drive 識別碼', '上傳狀態', '版本', '展示狀態', '建立時間', '更新時間'];
      data = works.map(work => [
        work.code, work.title, work.groupName, work.uploader?.name || '教師', work.creators.map(person => person.name).join('、'),
        work.topic, work.audience, work.pages, work.bytes, work.originalName, work.pdfId, work.coverId,
        work.uploadStatus, work.version, work.status, work.createdAt, work.updatedAt,
      ]);
      break;
    case 'reviews':
      label = '評量紀錄';
      header = ['作品編號', '繪本名稱', '班級', '座號', '評量者', '類型', ...settings.rubric.map(item => item.name),
        '百分制分數', '給作者的建議', '建立時間', '更新時間'];
      data = reviews.map(review => {
        const work = workMap.get(review.workId);
        const student = studentMap.get(review.studentId);
        const ratings = rowRatings_(review);
        const type = work && work.creatorIds.includes(review.studentId) ? '自評' : '互評';
        return [work?.code, work?.title, student?.className, student?.seat, student?.name, type, ...ratings,
          weightedRating_(ratings, settings.rubric), review.feedback, review.createdAt, review.updatedAt];
      });
      break;
    case 'feedback':
      label = '匿名文字回饋';
      header = ['作品編號', '繪本名稱', '給作者的建議'];
      data = works.flatMap(work => work.feedback.map(feedback => [work.code, work.title, feedback.text]));
      break;
    case 'grades':
      label = '個人成績';
      header = ['班級', '座號', '姓名', '組別', '個人成績', '作品編號', '繪本名稱', '作品成績'];
      data = grades.flatMap(grade => {
        const prefix = [grade.className, grade.seat, grade.name, grade.groupName, grade.score];
        return grade.works.length ? grade.works.map(work => [...prefix, work.code, work.title, work.score]) : [prefix];
      });
      break;
    case 'summary':
      label = '作品統計';
      header = ['作品編號', '繪本名稱', '創作者', '展示狀態', '教師評分', '自評平均', '自評份數', '互評平均', '互評份數',
        '加權總分', ...settings.rubric.map(item => '自評 ' + item.name), ...settings.rubric.map(item => '互評 ' + item.name)];
      data = works.map(work => [
        work.code, work.title, work.creators.map(creator => creator.name).join('、'), work.status, work.teacherScore?.total,
        roundScore_(work.self.average), work.self.count, roundScore_(work.peer.average), work.peer.count, roundScore_(work.weightedScore),
        ...work.self.criteria.map(roundScore_), ...work.peer.criteria.map(roundScore_),
      ]);
      break;
    default:
      fail_('FIELD', '請選擇可匯出的資料類型。');
  }
  return {
    filename: label + '.csv',
    csv: '\uFEFF' + [header, ...data].map(row => row.map(csvCell_).join(',')).join('\r\n'),
  };
}
