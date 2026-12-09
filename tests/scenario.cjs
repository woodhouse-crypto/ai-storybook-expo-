const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createGasRuntime } = require('./gas-runtime.cjs');
const { groups, pdfFixture } = require('./fixtures.cjs');

const cover = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAFf/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==';
const requestId = () => crypto.randomUUID();
const originalName = '二年甲班_林芊妤_原始電子書.pdf';
const sampleReview = {
  self: [5, 5, 4, 4, 3],
  peer: [4, 3, 2, 1, 5],
  teacher: [5, 4, 5, 4, 3],
};

function createScenario() {
  const gas = createGasRuntime();
  const rpc = (action, payload = {}, token = '') => gas.call('rpc', action, payload, token);
  const call = (action, payload, token) => {
    const result = rpc(action, payload, token);
    assert.equal(result.ok, true, action + ': ' + JSON.stringify(result));
    return result.data;
  };
  const deny = (action, payload, token, code) => {
    const result = rpc(action, payload, token);
    assert.equal(result.ok, false, action + ': ' + JSON.stringify(result));
    assert.ok(result.error.message, 'Errors include readable messages');
    if (code) assert.equal(result.error.code, code);
    return result.error;
  };
  gas.call('initializeDatabase_');
  const teacherCode = gas.properties.get('TEACHER_CODE');
  assert.ok(teacherCode, 'Initialization issued an admin login code');
  gas.setActiveEmail('');
  const teacher = call('login', { kind: 'teacher', code: teacherCode }).token;
  const classroom = groups.map((group) => ({ source: group, members: [], works: [] }));

  function upload(token, options = {}) {
    const buffer = options.buffer || pdfFixture({ pages: options.pages });
    const payload = { requestId: options.requestId || requestId(), originalName: options.originalName || originalName,
      size: buffer.length, pages: (options.pages || [[320, 450], [720, 400]]).length, workId: options.workId };
    let upload = call('pdfBegin', payload, token);
    const uploadId = upload.uploadId;
    while (!upload.ready && upload.offset < buffer.length) {
      const data = buffer.subarray(upload.offset, upload.offset + (upload.chunkSize || 512 * 1024)).toString('base64');
      const result = call('pdfChunk', { uploadId, offset: upload.offset, data }, token);
      assert.ok(result.offset > upload.offset, 'PDF transfer advanced');
      upload = { ...upload, ...result };
    }
    return call('pdfFinish', { uploadId, cover: options.cover }, token);
  }

  function enroll() {
    for (const group of classroom) {
      const { codes } = call('issueCodes', { count: group.source.members.length }, teacher);
      const [first, ...others] = group.source.members;
      const representative = call('register', { ...first, code: codes[0].code, groupName: group.source.name });
      const { group: rosterGroup } = call('roster', {}, representative.token);
      group.members.push({ ...first, ...representative, code: codes[0].code });
      group.group = rosterGroup;
      for (const [index, member] of others.entries()) {
        const code = codes[index + 1].code;
        const registration = call('register', { ...member, code, groupCode: rosterGroup.code || rosterGroup.groupCode || rosterGroup.joinCode });
        group.members.push({ ...member, ...registration, code });
      }
    }
    return classroom;
  }

  function submitWorks() {
    for (const group of classroom) {
      const token = group.members[0].token;
      for (const { creators, ...source } of group.source.works) {
        const request = requestId();
        const receipt = upload(token, { requestId: request });
        const payload = { ...source, requestId: request, creatorIds: creators.map((index) => group.members[index].user.id),
          pdfReceipt: receipt.uploadId };
        const result = call('saveWork', payload, token);
        group.works.push({ ...source, creators, payload, upload: receipt, work: result.work || result });
      }
    }
    return classroom.flatMap(({ works }) => works);
  }

  return { gas, rpc, call, deny, teacher, teacherCode, classroom, enroll, submitWorks, upload };
}

module.exports = { createScenario, requestId, cover, originalName, sampleReview };
