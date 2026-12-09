(() => {
  'use strict';

  const phases = [
    [1, '作品登錄', '學生可建立身分、登錄作品及閱讀已展示的繪本。'],
    [2, '展示與評量', '學生可閱讀及送出評量。作品清單鎖定，教師仍可修正資料。'],
    [3, '評量結算', '學生評量截止，教師可檢視評量、評分與結算。'],
    [4, '成果公布', '保留匿名展覽館，呈現教師已確認公布的獎項。']
  ];
  const tabs = [
    ['overview', '總覽'], ['students', '學生進度'], ['works', '作品管理'],
    ['results', '評量與成績'], ['awards', '獎項公布'], ['settings', '活動設定']
  ];
  const topics = ['網路交友', '網路交易', '網路霸凌', '個人資料保護', '假訊息辨識', '網路沉迷', '智慧財產權', '其他'];
  const audiences = ['幼兒園', '國小低年級', '國小中年級', '國小高年級', '國中', '其他'];
  const scoreLabels = ['待加強', '尚可', '符合基本要求', '表現良好', '非常優秀'];
  let selectedTab = 'overview';

  function h(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value == null || value === false) continue;
      if (key === 'className') node.className = value;
      else if (key === 'on') {
        for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
      } else if (key === 'value') node.value = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat(Infinity)) {
      if (child != null && child !== false) node.append(child);
    }
    return node;
  }

  const group = (label, control, extra) => h('label', {className:'teacher-field'}, h('span', {}, label), control, extra);
  const input = (name, value, attributes) => h('input', {name, value:value ?? '', ...attributes});
  const textarea = (name, value, attributes) => h('textarea', {name, value:value ?? '', ...attributes});
  const percent = value => `${Math.round(value ?? 0)}%`;
  const score = value => value == null ? '尚無資料' : Number(value).toLocaleString('zh-TW', {maximumFractionDigits:2});
  const int = value => Number(value ?? 0).toLocaleString('zh-TW');
  const empty = (text = '目前尚無資料。') => h('p', {className:'teacher-empty'}, text);
  const errorBox = () => h('p', {className:'teacher-error', role:'alert', hidden:true});
  const newRequestId = () => globalThis.crypto?.randomUUID?.() ??
    [...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(value => value.toString(16).padStart(2, '0')).join('');
  const table = (columns, rows) => h('div', {className:'teacher-table-scroll', tabindex:'0', 'aria-label':'可水平捲動的資料表'},
    h('table', {className:'teacher-table'},
      h('thead', {}, h('tr', {}, columns.map(label => h('th', {scope:'col'}, label)))),
      h('tbody', {}, rows.map(row => h('tr', {}, row.map(cell => h('td', {}, cell ?? '—')))))
    )
  );
  const panel = (title, ...children) => h('section', {className:'teacher-panel'}, h('h2', {}, title), children);
  const actions = (...children) => h('div', {className:'teacher-actions'}, children);
  const btn = (label, handler, tone = 'secondary') => h('button', {
    type:'button', className:`teacher-button teacher-button--${tone}`, on:{click:handler}
  }, label);

  function formatDate(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('zh-TW', {timeZone:'Asia/Taipei', hour12:false, dateStyle:'short', timeStyle:'short'});
  }

  function formatBytes(value) {
    if (!value) return '—';
    return value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(value / 1024))} KB`;
  }

  function setError(target, error) {
    target.textContent = error ? (error.message || '操作未完成，請確認網路後重試。') : '';
    target.hidden = !error;
  }

  function statusPill(status) {
    const labels = {active:'展示中', inactive:'已停用', removed:'已移除'};
    return h('span', {className:`teacher-pill ${status === 'active' ? 'teacher-pill--active' : ''}`}, labels[status] || '未知');
  }

  function brandProgress(value) {
    return h('progress', {className:'teacher-progress', max:100, value:Math.min(100, Math.max(0, Number(value) || 0)), 'aria-label':'評量完成率'});
  }

  function select(name, options, value, attributes = {}) {
    const node = h('select', {name, ...attributes}, options.map(([id, label]) => h('option', {value:id}, label)));
    if (value != null) node.value = String(value);
    return node;
  }

  function suggestionField(name, label, value, suggestions) {
    const id = `teacher-${name}-suggestions`;
    return group(label, h('div', {},
      input(name, value, {required:true, maxlength:64, list:id}),
      h('datalist', {id}, suggestions.map(entry => h('option', {value:entry})))
    ));
  }

  function applyCopy(text, label, notify, fallback) {
    if (!text) return;
    const copyLegacy = () => {
      const area = h('textarea', {className:'teacher-copy-source', readonly:true}, text);
      (fallback || document.body).append(area);
      area.select();
      const copied = document.execCommand?.('copy');
      area.remove();
      if (copied) notify(label);
      else notify('無法自動複製，請選取畫面上的文字後複製。');
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => notify(label), copyLegacy);
    else copyLegacy();
  }

  function saveCsv({filename, csv}) {
    const url = URL.createObjectURL(new Blob([csv.charCodeAt(0) === 0xfeff ? csv : '\uFEFF' + csv], {type:'text/csv;charset=utf-8'}));
    const link = h('a', {href:url, download:filename || '成果展.csv'});
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function openDialog(root, title) {
    const content = h('div', {className:'teacher-dialog-content'});
    const dialog = h('dialog', {className:'teacher-dialog', 'aria-label':title},
      h('div', {className:'teacher-dialog-header'}, h('h2', {}, title), btn('關閉', () => {
        if (!dialog.querySelector('[data-teacher-busy]')) dialog.close();
      })),
      content
    );
    dialog.addEventListener('cancel', event => {
      if (dialog.querySelector('[data-teacher-busy]')) event.preventDefault();
    });
    dialog.addEventListener('close', () => dialog.remove());
    root.append(dialog);
    dialog.showModal();
    return {dialog, content, close:() => dialog.close()};
  }

  function confirmIn(root, message) {
    return new Promise(resolve => {
      const view = openDialog(root, '請確認操作');
      view.dialog.addEventListener('close', () => resolve(false), {once:true});
      view.content.append(h('p', {}, message), actions(
        btn('取消', view.close),
        btn('確定', () => {resolve(true); view.close();}, 'primary')
      ));
    });
  }

  function formSave(form, label, callback) {
    const status = h('p', {className:'teacher-save-status', role:'status'});
    const error = errorBox();
    const submit = h('button', {className:'teacher-button teacher-button--primary', type:'submit'}, label);
    form.append(error, actions(submit, status));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      form.setAttribute('data-teacher-busy', '');
      status.textContent = '處理中…';
      setError(error);
      try {
        const completed = await callback(new FormData(form), status, submit);
        status.textContent = completed === false ? '' : '操作完成。';
      } catch (failure) {
        status.textContent = '';
        setError(error, failure);
      } finally {
        submit.disabled = false;
        form.removeAttribute('data-teacher-busy');
      }
    });
    return form;
  }

  function mountTeacher(root, {api, openReader, onSettings = () => {}, notify = () => {}}) {
    let data;
    let loading = false;
    let reloadRequested = false;
    let studentFilters = {};
    const shell = h('div', {className:'teacher-shell'});
    const heading = h('div', {className:'teacher-heading'},
      h('p', {}, '查看活動進度、管理作品與結算成績。'),
      btn('重新整理', () => refresh(), 'secondary')
    );
    const navigation = h('nav', {className:'teacher-navigation', 'aria-label':'教師後臺功能'});
    const error = errorBox();
    const section = h('div', {className:'teacher-section'});
    shell.append(heading, navigation, error, section);
    root.replaceChildren(shell);

    function render() {
      if (!shell.isConnected) return;
      navigation.replaceChildren(...tabs.map(([key, label]) => h('button', {
        type:'button', className:'teacher-tab', 'aria-current':key === selectedTab ? 'page' : undefined,
        on:{click:() => { selectedTab = key; render(); }}
      }, label)));
      const pages = {overview, students, works, results, awards, settings};
      section.replaceChildren(data ? pages[selectedTab]() : h('p', {role:'status'}, '載入教師資料中…'));
    }

    async function refresh() {
      if (loading) { reloadRequested = true; return; }
      loading = true;
      section.setAttribute('aria-busy', 'true');
      setError(error);
      try {
        const snapshot = await api('admin');
        if (!shell.isConnected) return;
        data = snapshot;
        onSettings(data.settings);
        render();
      } catch (failure) {
        if (!data) section.replaceChildren();
        setError(error, failure);
      } finally {
        loading = false;
        section.removeAttribute('aria-busy');
        if (reloadRequested && shell.isConnected) {
          reloadRequested = false;
          void refresh();
        }
      }
    }

    function makeExport(kind, text) {
      return btn(text, async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try { saveCsv(await api('exportData', {kind})); }
        catch (failure) { notify(failure.message); }
        finally { button.disabled = false; }
      });
    }

    function overview() {
      const counts = data.counts || {};
      const active = data.works.filter(work => work.status === 'active');
      const reviewsExpected = counts.expected ?? data.students.length * active.length;
      const total = counts.reviews ?? active.reduce((sum, work) => sum + work.self.count + work.peer.count, 0);
      const complete = counts.completedStudents ?? data.students.filter(student => active.length > 0 && student.remaining === 0).length;
      const rate = counts.percent ?? (reviewsExpected > 0 ? total * 100 / reviewsExpected : 0);
      const metrics = [
        ['已登錄組別', counts.groups ?? data.groups.length],
        ['已登錄學生', counts.students ?? data.students.length],
        ['已登錄作品', data.works.filter(work => work.status !== 'removed').length],
        ['已收到自評', counts.self ?? active.reduce((sum, work) => sum + work.self.count, 0)],
        ['已收到互評', counts.peer ?? active.reduce((sum, work) => sum + work.peer.count, 0)],
        ['已收到評量', total],
        ['預計評量總數', reviewsExpected],
        ['已完成學生', complete],
        ['尚未完成學生', counts.incompleteStudents ?? data.students.length - complete]
      ];
      const byClass = new Map();
      for (const student of data.students) {
        const totals = byClass.get(student.className) || {done:0, expected:0};
        totals.done += student.completed;
        totals.expected += student.completed + student.remaining;
        byClass.set(student.className, totals);
      }
      const current = phases.find(([id]) => id === Number(data.settings.phase));
      const phaseLabel = current?.[1] || '待設定';
      return h('div', {className:'teacher-stack'},
        h('section', {className:'teacher-overview-banner'},
          h('div', {}, h('p', {className:'teacher-overline'}, '目前活動階段'), h('h2', {}, phaseLabel), h('p', {}, current?.[2] || '')),
          btn('切換活動階段', () => {selectedTab = 'settings'; render();})
        ),
        h('div', {className:'teacher-metrics'}, metrics.map(([label, value]) =>
          h('div', {className:'teacher-metric'}, h('span', {}, label), h('strong', {}, int(value))))),
        panel('全體評量完成率',
          h('div', {className:'teacher-progress-label'}, h('strong', {}, percent(rate)), h('span', {}, `已收到 ${int(total)}／${int(reviewsExpected)} 份評量`)),
          brandProgress(rate),
          actions(makeExport('summary', '匯出統計 CSV'), data.spreadsheetUrl ? h('a', {href:data.spreadsheetUrl, target:'_blank', rel:'noopener noreferrer', className:'teacher-button'}, '開啟 Google 試算表') : null)
        ),
        byClass.size ? panel('各班級評量進度', h('div', {className:'teacher-stack'}, [...byClass].map(([className, totals]) => {
          const classPercent = totals.expected ? totals.done * 100 / totals.expected : 0;
          return h('div', {className:'teacher-class-progress'},
            h('span', {}, className),
            brandProgress(classPercent),
            h('strong', {}, `${int(totals.done)}／${int(totals.expected)} 份（${percent(classPercent)}）`)
          );
        }))) : null
      );
    }

    function students() {
      const list = h('div', {className:'teacher-stack'});
      const fields = [
        ['className', '班級'], ['seat', '座號'], ['name', '姓名'], ['groupName', '組別']
      ];
      const filterInputs = fields.map(([name, label]) => group(label, input(name, studentFilters[name], {
        type:'search', placeholder:`搜尋${label}`, on:{input:event => {
          studentFilters[name] = event.currentTarget.value;
          updateTable();
        }}
      })));
      const updateTable = () => {
        const matching = data.students.filter(student => fields.every(([key]) =>
          String(student[key] ?? '').toLowerCase().includes((studentFilters[key] || '').trim().toLowerCase())));
        list.replaceChildren(h('p', {className:'teacher-muted', role:'status'}, `顯示 ${matching.length}／${data.students.length} 位學生`),
          matching.length ? table(['班級', '座號', '姓名', '組別', '已完成', '尚未評量', '進度', '待評作品', '最近評量'],
            matching.map(student => [
              student.className, student.seat, student.name, student.groupName, int(student.completed), int(student.remaining),
              h('div', {className:'teacher-progress-cell'}, percent(student.percent), brandProgress(student.percent)),
              student.missing?.length ? h('details', {},
                h('summary', {}, `查看 ${student.missing.length} 件`),
                h('ul', {className:'teacher-compact-list'}, student.missing.map(work => h('li', {}, `${work.code} ${work.title}`)))
              ) : '—', formatDate(student.lastReviewedAt)
            ])) : empty('找不到符合條件的學生。'));
      };
      updateTable();
      return h('div', {className:'teacher-stack'},
        panel('學生進度',
          actions(btn('核發個人登入代碼', () => issueCodes(), 'primary'), makeExport('students', '匯出學生進度 CSV')),
          h('div', {className:'teacher-grid teacher-grid--four'}, filterInputs), list
        ),
        panel('組別與加入代碼',
          data.groups.length ? table(['組別', '加入代碼', '組員人數'], data.groups.map(entry => [
            entry.name,
            entry.code ? h('div', {className:'teacher-inline'}, h('code', {}, entry.code), btn('複製', () => applyCopy(entry.code, '已複製組別代碼。', notify))) : '—',
            int(data.students.filter(student => student.groupId === entry.id).length)
          ])) : empty('尚未建立組別。')
        )
      );
    }

    function issueCodes() {
      const view = openDialog(shell, '核發個人登入代碼');
      const output = h('div', {className:'teacher-stack', 'aria-live':'polite'});
      const mode = select('mode', [
        ['range', '依班級與連續座號核發'], ['seats', '依班級、座號逐筆核發或重設'], ['count', '批次產生未綁定代碼']
      ], 'range');
      const count = group('代碼份數', input('count', 30, {type:'number', min:1, max:150, required:true}));
      const seats = group('班級與座號', textarea('seats', '', {rows:4, placeholder:'101,01\n101,02', required:true}), h('small', {}, '每行一位學生，班級與座號以逗號分隔。'));
      const range = h('div', {className:'teacher-grid teacher-grid--three'},
        group('班級', input('className', '', {required:true, maxlength:40})),
        group('起始座號', input('first', 1, {type:'number', required:true, min:1, max:9999})),
        group('結束座號', input('last', 30, {type:'number', required:true, min:1, max:9999}))
      );
      const rotate = h('label', {className:'teacher-check'}, input('rotate', 'yes', {type:'checkbox'}), '撤銷舊代碼並重設');
      const sync = () => {
        for (const [container, shown] of [[count, mode.value === 'count'], [seats, mode.value === 'seats'],
          [range, mode.value === 'range'], [rotate, mode.value === 'seats']]) {
          container.hidden = !shown;
          container.querySelectorAll('input, textarea').forEach(control => { control.disabled = !shown; });
        }
      };
      mode.addEventListener('change', sync);
      sync();
      const form = h('form', {className:'teacher-stack'}, group('核發方式', mode), range, count, seats, rotate);
      formSave(form, '產生代碼', async fields => {
        let payload = {count:Number(fields.get('count'))};
        if (fields.get('mode') === 'range') {
          const start = Number(fields.get('first'));
          const length = Number(fields.get('last')) - start + 1;
          if (length < 1 || length > 150) throw new Error('一次可核發 1 至 150 位學生的代碼，結束座號須大於或等於起始座號。');
          payload = {seats:Array.from({length}, (_, index) => ({className:fields.get('className'), seat:String(start + index)}))};
        }
        if (fields.get('mode') === 'seats') {
          const rows = String(fields.get('seats') || '').split(/\n/).map(row => row.trim()).filter(Boolean);
          if (!rows.length) throw new Error('請輸入至少一筆班級與座號。');
          payload = {seats:rows.map(row => {
            const cells = row.split(/[,，]/).map(value => value.trim());
            if (cells.length !== 2 || cells.some(value => !value)) throw new Error('每行請輸入班級及座號，並以逗號分隔。');
            return {className:cells[0], seat:cells[1]};
          }), rotate:fields.get('rotate') === 'yes'};
          if (payload.rotate && !await confirmIn(shell, '重設後，舊代碼和先前的登入階段會失效。確定重設？')) return false;
        }
        const response = await api('issueCodes', payload);
        const codes = response.codes || [];
        const lines = codes.map(item => [item.className, item.seat, item.code].filter(Boolean).join('\t')).join('\n');
        output.replaceChildren(
          h('h3', {}, `本次核發 ${codes.length} 組代碼`),
          h('p', {className:'teacher-muted'}, '請個別交付代碼，並先保留副本。代碼可用於首次登錄及之後登入。'),
          h('textarea', {className:'teacher-code-output', readonly:true, rows:Math.min(10, Math.max(3, codes.length)), 'aria-label':'本次核發代碼'}, lines),
          actions(btn('複製代碼', () => applyCopy(lines, '已複製登入代碼。', notify, view.content)))
        );
      });
      view.content.append(form, output);
    }

    function works() {
      const rows = data.works.map(work => [
        h('strong', {}, work.code),
        h('div', {className:'teacher-work-title'}, h('strong', {}, work.title), h('small', {}, `${work.topic}・${work.audience}`)),
        work.groupName,
        creatorDetails(work.creators),
        h('div', {className:'teacher-work-title'}, h('span', {}, formatBytes(work.bytes), '・', work.pages ? `${work.pages} 頁` : '頁數待確認'),
          h('small', {}, fileStatus(work), work.version ? `｜第 ${work.version} 版` : '')),
        statusPill(work.status),
        actions(
          btn('預覽 PDF', () => openReader(work)),
          btn('編輯', () => workEditor(work)),
          btn(work.status === 'active' ? '停用' : '恢復', () => updateStatus(work, work.status === 'active' ? 'inactive' : 'active'))
        )
      ]);
      return panel('作品管理',
        actions(btn('新增作品', () => workEditor(), 'primary'), makeExport('works', '匯出作品 CSV'),
          data.driveFolderUrl ? h('a', {href:data.driveFolderUrl, target:'_blank', rel:'noopener noreferrer', className:'teacher-button'}, '開啟 Google Drive 資料夾') : null,
          btn('清理逾期 PDF 暫存', async event => {
            const trigger = event.currentTarget;
            if (!await confirmIn(shell, '清理已逾期的上傳暫存。已登錄的作品會保留。確定清理？')) return;
            trigger.disabled = true;
            try {
              const response = await api('pdfCleanAbandoned');
              notify(`已清理 ${int(response.cleaned)} 筆逾期上傳暫存。`);
            } catch (failure) {
              notify(failure.message);
            } finally {
              trigger.disabled = false;
            }
          })
        ),
        rows.length ? table(['編號', '繪本', '組別', '實際創作者', 'PDF', '狀態', '操作'], rows) : empty('尚未登錄作品。')
      );
    }

    function fileStatus(work) {
      const state = work.uploadStatus;
      return {ready:'已儲存至 Drive', complete:'已儲存至 Drive', uploaded:'已儲存至 Drive', failed:'儲存失敗',
        uploading:'上傳中', missing:'找不到檔案', pending:'待上傳'}[state] ||
        (work.version ? '已記錄 Drive 檔案' : '待上傳');
    }

    function creatorDetails(creators) {
      if (!creators?.length) return '—';
      const names = creators.map(person => typeof person === 'string' ? person : person.name);
      return h('details', {},
        h('summary', {}, names.join('、')),
        h('ul', {className:'teacher-compact-list'}, creators.map(person =>
          h('li', {}, typeof person === 'string' ? person : [person.className, person.seat, person.name].filter(Boolean).join('・'))
        ))
      );
    }

    async function updateStatus(work, status, close) {
      let message;
      if (status === 'removed') message = '移除此作品後，學生將無法閱讀或評量。既有紀錄會保留。確定移除？';
      else if (status === 'inactive') message = '停用後，作品會從展覽館和學生評量任務移除。確定停用？';
      else message = '恢復後，作品會重新列入展覽與評量進度。確定恢復？';
      if (!await confirmIn(shell, message)) return;
      setError(error);
      try {
        await api('setWorkStatus', {id:work.id, status, confirm:true});
        close?.();
        notify(status === 'active' ? '作品已恢復。' : status === 'removed' ? '作品已移除。' : '作品已停用。');
        await refresh();
      } catch (failure) {
        notify(failure.message);
      }
    }

    function workEditor(work) {
      if (!data.groups.length) {
        notify('目前尚未建立組別。請先請學生建立組別與組員。');
        return;
      }
      const view = openDialog(shell, work ? '編輯作品' : '新增作品');
      const form = h('form', {className:'teacher-stack'});
      let requestId = newRequestId();
      let prepared, pdfReceipt;
      let preparation = Promise.resolve();
      let selection = 0;
      let saved = false;
      view.dialog.addEventListener('close', () => {
        if (!saved && prepared) void window.BookPDF.abortUpload(api, prepared);
      });
      const groupOptions = data.groups.map(entry => [entry.id, entry.name]);
      const groupChoice = select('groupId', groupOptions, work?.groupId, {required:true});
      const creatorList = h('div', {className:'teacher-creator-list'});
      const selectedCreators = new Set(work?.creatorIds || []);
      const updateCreators = () => {
        const members = data.students.filter(student => student.groupId === groupChoice.value);
        creatorList.replaceChildren(...(members.length ? members.map(student =>
          h('label', {className:'teacher-check teacher-creator'},
            input('creatorIds', student.id, {
              type:'checkbox', checked:selectedCreators.has(student.id),
              on:{change:event => event.currentTarget.checked ? selectedCreators.add(student.id) : selectedCreators.delete(student.id)}
            }), h('span', {}, student.name, h('small', {}, [student.className, student.seat].filter(Boolean).join('・')))
          )) : [empty('這個組別尚未建立組員。')]));
      };
      groupChoice.addEventListener('change', updateCreators);
      updateCreators();
      form.append(
        h('div', {className:'teacher-grid teacher-grid--two'},
          group('繪本名稱', input('title', work?.title, {required:true, maxlength:100})),
          group('所屬組別', groupChoice),
          suggestionField('topic', '數位素養主題', work?.topic, topics),
          suggestionField('audience', '預計閱讀對象', work?.audience, audiences)
        ),
        h('fieldset', {className:'teacher-fieldset'}, h('legend', {}, '實際參與創作的組員'), creatorList)
      );
      if (work) {
        const pdfTools = h('div', {className:'teacher-actions'});
        const pdfDriveStatus = h('p', {className:'teacher-muted', role:'status'});
        const doPdf = (label, handler) => btn(label, async event => {
          const trigger = event.currentTarget;
          trigger.disabled = true;
          try { await handler(); }
          catch (failure) { notify(failure.message); }
          finally { trigger.disabled = false; }
        });
        pdfTools.append(
          btn('預覽 PDF', () => {view.close(); openReader(work);}),
          doPdf('下載原始 PDF', () => window.BookPDF.download(api, work)),
          doPdf('重新擷取封面', async () => {
            await window.BookPDF.regenerate(api, work);
            notify('封面縮圖已更新。');
          }),
          doPdf('檢查 Drive 檔案', async () => {
            pdfDriveStatus.textContent = '正在檢查 Drive 檔案…';
            try {
              const status = await api('pdfStatus', {workId:work.id});
              const labels = {ready:'檔案存在，格式與大小符合記錄。', missing:'Drive 找不到這份檔案。',
                trashed:'檔案已移至 Google Drive 垃圾桶。', mismatch:'檔案格式或大小與記錄不符。'};
              pdfDriveStatus.textContent = labels[status.status] || '無法判定檔案狀態。';
            } catch (failure) {
              pdfDriveStatus.textContent = failure.message;
            }
          })
        );
        form.append(h('div', {className:'teacher-pdf-card'},
          h('strong', {}, '目前的 PDF 檔案'),
          h('p', {}, [work.originalName, work.pages ? `${work.pages} 頁` : null, formatBytes(work.bytes), fileStatus(work), work.version ? `第 ${work.version} 版` : null].filter(Boolean).join('・')),
          h('p', {className:'teacher-muted'}, `登錄者：${work.uploader?.name || '教師'}
登錄時間：${formatDate(work.createdAt)}
更新時間：${formatDate(work.updatedAt)}`),
          pdfTools, pdfDriveStatus
        ));
      }
      const pdfInfo = h('div', {className:'teacher-stack', 'aria-live':'polite'});
      const pdfError = errorBox();
      const uploadProgress = h('progress', {className:'teacher-progress', max:100, value:0, 'aria-label':'PDF 上傳進度', hidden:true});
      const pdfFile = input('pdf', null, {type:'file', accept:'application/pdf,.pdf', required:!work});
      pdfFile.removeAttribute('value');
      pdfFile.addEventListener('change', () => {
        if (prepared) void window.BookPDF.abortUpload(api, prepared);
        const selected = pdfFile.files?.[0];
        const currentSelection = ++selection;
        prepared = pdfReceipt = null;
        requestId = newRequestId();
        pdfInfo.replaceChildren();
        uploadProgress.hidden = true;
        setError(pdfError);
        if (!selected) return;
        pdfInfo.append(h('p', {}, selected.name, '・', formatBytes(selected.size), '・讀取頁數與封面中…'));
        preparation = (async () => {
          try {
            const maximum = Number(data.settings.pdfMaxMb) || 20;
            if (selected.size > maximum * 1024 * 1024) throw new Error(`PDF 超過 ${maximum} MB，請改選較小的檔案。`);
            const inspected = await window.BookPDF.prepare(selected, maximum);
            if (currentSelection !== selection) return;
            prepared = inspected;
            pdfInfo.replaceChildren(
              h('p', {}, selected.name, '・', formatBytes(selected.size), `・${prepared.pages} 頁`),
              prepared.coverUrl ? h('img', {className:'teacher-cover-preview', src:prepared.coverUrl, alt:'從 PDF 第一頁擷取的封面'}) :
                h('p', {className:'teacher-muted'}, '封面預覽無法產生，上傳後會顯示預設封面。'),
              btn('清除選擇', () => {pdfFile.value = ''; pdfFile.dispatchEvent(new Event('change'));})
            );
          } catch (failure) {
            if (currentSelection === selection) {
              pdfInfo.replaceChildren(h('p', {}, selected.name, '・', formatBytes(selected.size)));
              setError(pdfError, failure);
            }
          }
        })();
      });
      form.append(
        group(work ? '選擇新的 PDF 檔案' : 'PDF 繪本檔案', pdfFile, h('small', {}, `每件作品限一份 PDF，目前上限為 ${data.settings.pdfMaxMb || 20} MB。`)),
        pdfInfo, pdfError, uploadProgress
      );
      if (work?.reviewCount) form.append(h('p', {className:'teacher-callout'}, `此作品已收到 ${work.reviewCount} 份評量。更換 PDF 後，原有評量會保留，請確認仍適用於新版。`));
      formSave(form, '儲存作品', async (fields, status) => {
        const creatorIds = fields.getAll('creatorIds');
        if (creatorIds.length === 0) throw new Error('請至少選擇一位實際參與創作的組員。');
        await preparation;
        if ((!work || pdfFile.files?.length) && !prepared && !pdfReceipt) throw new Error('請重新選擇有效的 PDF 檔案。');
        let confirm = false;
        if (!work && Number(data.settings.phase) > 1) {
          confirm = await confirmIn(shell, '此時新增作品會增加每位學生的評量任務。確定繼續？');
          if (!confirm) return false;
        }
        if (work?.reviewCount && prepared) {
          confirm = await confirmIn(shell, '此作品已有評量，換檔後會保留既有評量。確定更換 PDF？');
          if (!confirm) return false;
        }
        pdfFile.disabled = true;
        try {
          if (prepared && !pdfReceipt) {
            uploadProgress.hidden = false;
            uploadProgress.value = 0;
            status.textContent = '上傳 PDF 中…';
            const uploaded = await window.BookPDF.upload(api, prepared, {
              workId:work?.id, requestId, onProgress:value => { uploadProgress.value = value; }
            });
            pdfReceipt = uploaded?.uploadId || uploaded;
          }
          status.textContent = '儲存作品資料中…';
          const payload = {
            requestId, id:work?.id, groupId:fields.get('groupId'), title:fields.get('title'),
            topic:fields.get('topic'), audience:fields.get('audience'), creatorIds,
            pdfReceipt, confirm
          };
          try {
            await api('saveWork', payload);
          } catch (failure) {
            if (failure.code !== 'CONFIRM' || payload.confirm) throw failure;
            if (!await confirmIn(shell, failure.message)) return false;
            await api('saveWork', {...payload, confirm:true});
          }
          saved = true;
          view.close();
          notify('PDF 與作品資料已儲存。');
          await refresh();
        } finally {
          pdfFile.disabled = false;
        }
      });
      view.content.append(form);
      if (work && work.status !== 'removed') view.content.append(actions(btn('移除重複作品', () => updateStatus(work, 'removed', view.close), 'danger')));
    }

    function results() {
      const shown = data.works.filter(work => work.status !== 'removed');
      const grades = data.grades || [];
      const criteria = data.settings.rubric;
      const resultRows = shown.map(work => [
        `${work.code} ${work.title}`, creatorDetails(work.creators),
        `${score(work.self.average)}（${int(work.self.count)} 份）`,
        `${score(work.peer.average)}（${int(work.peer.count)} 份）`,
        h('details', {}, h('summary', {}, '五項平均'),
          h('ul', {className:'teacher-compact-list'}, criteria.map((criterion, index) =>
            h('li', {}, `${criterion.name}｜自評 ${score(work.self.criteria?.[index])}，互評 ${score(work.peer.criteria?.[index])}`)))),
        work.teacherScore ? score(work.teacherScore.total) : '尚無資料',
        work.weightedScore == null ? '尚未結算' : score(work.weightedScore),
        actions(btn('教師評分', () => teacherScore(work)),
          btn(`文字回饋（${work.feedback?.length || 0}）`, () => feedbackDialog(work)))
      ]);
      return h('div', {className:'teacher-stack'},
        panel('作品評量統計',
          actions(makeExport('reviews', '匯出評量紀錄 CSV'), makeExport('feedback', '匯出匿名回饋 CSV'), makeExport('summary', '匯出作品統計 CSV'),
            btn('更新 Summary 工作表', async event => {
              const trigger = event.currentTarget;
              trigger.disabled = true;
              try {
                await api('refreshSummary');
                notify('Summary 工作表已更新。');
              } catch (failure) {
                notify(failure.message);
              } finally { trigger.disabled = false; }
            })
          ),
          resultRows.length ? table(['作品', '真實創作者', '自評平均', '互評平均', '規準平均', '教師評分', '加權總分', '操作'], resultRows) : empty('尚未登錄作品。')
        ),
        panel('個人成績彙整',
          actions(makeExport('grades', '匯出個人成績 CSV')),
          grades.length ? table(['班級', '座號', '姓名', '組別', '參與作品成績', '個人成績'], grades.map(entry => [
            entry.className, entry.seat, entry.name, entry.groupName,
            entry.works?.length ? h('details', {}, h('summary', {}, `查看 ${entry.works.length} 件`),
              h('ul', {className:'teacher-compact-list'}, entry.works.map(work => h('li', {},
                `${work.code} ${work.title}｜${work.score == null ? '尚未結算' : score(work.score)}`)))) : '無參與作品',
            entry.score == null ? '尚未結算' : score(entry.score)
          ])) : empty('尚無個人成績。')
        )
      );
    }

    function teacherScore(work) {
      const view = openDialog(shell, `教師評分｜${work.code} ${work.title}`);
      const form = h('form', {className:'teacher-stack'});
      data.settings.rubric.forEach((criterion, index) => {
        form.append(h('fieldset', {className:'teacher-fieldset'},
          h('legend', {}, `${criterion.name}（${criterion.weight}%）`),
          h('p', {className:'teacher-muted'}, criterion.description),
          h('div', {className:'teacher-score-choices'}, scoreLabels.map((label, scoreIndex) => {
            const value = scoreIndex + 1;
            return h('label', {className:'teacher-score-option'},
              input(`rating${index}`, value, {type:'radio', required:true, checked:Number(work.teacherScore?.ratings?.[index]) === value}),
              h('span', {}, h('strong', {}, String(value)), h('small', {}, label))
            );
          }))
        ));
      });
      form.append(group('教師意見（選填）', textarea('feedback', work.teacherScore?.feedback, {rows:3, maxlength:1000})));
      formSave(form, '儲存教師評分', async fields => {
        const ratings = data.settings.rubric.map((_, index) => Number(fields.get(`rating${index}`)));
        if (ratings.some(rating => rating < 1 || rating > 5)) throw new Error('請完成所有必填評分。');
        await api('saveTeacherScore', {workId:work.id, ratings, feedback:fields.get('feedback') || ''});
        view.close();
        notify('教師評分已儲存。');
        await refresh();
      });
      view.content.append(form);
    }

    function feedbackDialog(work) {
      const view = openDialog(shell, `文字回饋｜${work.code} ${work.title}`);
      const entries = work.feedback || [];
      if (!entries.length) {
        view.content.append(empty('這件作品尚未收到文字回饋。'));
        return;
      }
      const text = [`${work.code} ${work.title}`, ...entries.map(entry => entry.text)].join('\n\n');
      view.content.append(actions(btn('複製匿名回饋', () => applyCopy(text, '已複製匿名回饋。', notify, view.content))),
        h('ol', {className:'teacher-feedback-list'}, entries.map(entry => h('li', {}, entry.text)))
      );
    }

    function awards() {
      const entries = data.awards || [];
      const publication = data.settings.publication || {keys:[], revealCreators:false};
      const phase = Number(data.settings.phase);
      const canConfirm = phase >= 3;
      const choices = entries.map(award => {
        const rows = award.winners || [];
        const chosen = publication.winnerIds?.[award.key];
        return h('div', {className:'teacher-award'},
          h('label', {className:'teacher-check'},
            input('keys', award.key, {type:'checkbox', checked:(publication.keys || []).includes(award.key), disabled:!rows.length || !canConfirm}),
            h('strong', {}, award.label)
          ),
          rows.length ? h('ul', {}, rows.map(entry => h('li', {},
            h(rows.length > 1 && canConfirm ? 'label' : 'div', {className:'teacher-check'},
              rows.length > 1 && canConfirm ? input(`winner-${award.key}`, entry.id, {type:'checkbox', checked:!chosen || chosen.includes(entry.id)}) : null,
              h('span', {}, h('strong', {}, `${entry.code} ${entry.title}`),
                h('span', {className:'teacher-muted'}, `${score(entry.average)} 分（滿分 ${award.key === 'overall' ? 100 : 5}）・${int(entry.peerCount)} 份互評`))
            )
          ))) : h('p', {className:'teacher-muted'}, '尚無符合份數門檻的作品。')
        );
      });
      const form = h('form', {className:'teacher-stack'},
        h('p', {className:'teacher-muted'}, `目前每件作品須有至少 ${data.settings.minimumPeer} 份有效互評，才列入獎項評選。同分作品可並列，也可個別選擇要公布的得獎作品。`),
        phase < 3 ? h('p', {className:'teacher-callout'}, '進入「評量結算」後可確認獎項。') :
          phase === 3 ? h('p', {className:'teacher-callout'}, '目前可確認獎項。切換至「成果公布」後，勾選的獎項會公開。') : null,
        h('div', {className:'teacher-awards'}, choices),
        h('label', {className:'teacher-check'},
          input('revealCreators', 'yes', {type:'checkbox', checked:publication.revealCreators, disabled:!canConfirm}), '揭曉所公布獎項的得獎創作者')
      );
      if (canConfirm) formSave(form, phase === 4 ? '確認公布選擇' : '儲存獎項選擇', async fields => {
        const keys = fields.getAll('keys');
        const winnerIds = Object.fromEntries(entries.filter(award => keys.includes(award.key) && award.winners.length > 1).map(award => {
          const winners = fields.getAll(`winner-${award.key}`);
          if (!winners.length) throw new Error(`請至少為「${award.label}」保留一件並列作品。`);
          return [award.key, winners];
        }));
        await api('publishAwards', {keys, winnerIds, revealCreators:fields.get('revealCreators') === 'yes'});
        notify(phase === 4 ? '獎項公布選擇已更新。' : '獎項選擇已儲存。');
        await refresh();
      });
      return panel('成果展獎項', form);
    }

    function settings() {
      const current = data.settings;
      const phaseForm = h('form', {className:'teacher-stack'});
      const phaseChoice = h('div', {className:'teacher-phase-options'}, phases.map(([number, label, description]) =>
        h('label', {className:'teacher-phase-option'},
          input('phase', number, {type:'radio', required:true, checked:Number(current.phase) === number}),
          h('span', {}, h('strong', {}, label), h('small', {}, description))
        )
      ));
      phaseForm.append(phaseChoice);
      formSave(phaseForm, '套用活動階段', async fields => {
        const phase = Number(fields.get('phase'));
        if (phase === Number(current.phase)) return false;
        const target = phases.find(([number]) => number === phase);
        if (!await confirmIn(shell, `確定切換至「${target[1]}」？${target[2]}`)) return false;
        await api('setSettings', {phase});
        notify(`活動已切換至「${target[1]}」。`);
        await refresh();
      });
      const metaFields = [
        ['school', '學校', 64], ['course', '課程', 64], ['title', '活動名稱', 100],
        ['teacher', '授課教師', 50], ['subtitle', '首頁副標題', 140], ['workType', '作品類型', 24]
      ];
      const general = h('form', {className:'teacher-stack'},
        h('div', {className:'teacher-grid teacher-grid--two'}, metaFields.map(([key, label, limit]) =>
          group(label, input(key, current[key], {required:key !== 'subtitle', maxlength:limit})))),
        h('div', {className:'teacher-grid teacher-grid--two'},
          group('單一 PDF 大小上限（MB）', input('pdfMaxMb', current.pdfMaxMb, {type:'number', required:true, min:1, max:50})),
          group('獎項最低有效互評份數', input('minimumPeer', current.minimumPeer, {type:'number', required:true, min:1, max:1000}))
        )
      );
      formSave(general, '儲存活動設定', async fields => {
        const values = Object.fromEntries(metaFields.map(([key]) => [key, String(fields.get(key) || '').trim()]));
        await api('setSettings', {...values, pdfMaxMb:Number(fields.get('pdfMaxMb')), minimumPeer:Number(fields.get('minimumPeer'))});
        notify('活動設定已儲存。');
        await refresh();
      });
      const weights = [['teacher', '教師評分'], ['peer', '同儕互評'], ['self', '學生自評']];
      const grading = h('form', {className:'teacher-stack'},
        h('div', {className:'teacher-grid teacher-grid--three'}, weights.map(([key, label]) =>
          group(`${label}（%）`, input(key, current.weights[key], {type:'number', required:true, min:0, max:100})))),
        group('個人成績彙整方式', select('gradeStrategy', [
          ['average', '參與作品平均分數'], ['highest', '參與作品最高分數'], ['lowest', '參與作品最低分數']
        ], current.gradeStrategy))
      );
      formSave(grading, '儲存成績設定', async fields => {
        const values = Object.fromEntries(weights.map(([key]) => [key, Number(fields.get(key))]));
        if (Object.values(values).reduce((sum, weight) => sum + weight, 0) !== 100) throw new Error('三項成績權重合計須為 100%。');
        await api('setSettings', {weights:values, gradeStrategy:fields.get('gradeStrategy')});
        notify('成績設定已儲存。');
        await refresh();
      });
      const rubric = h('form', {className:'teacher-stack'}, current.rubric.map((criterion, index) =>
        h('fieldset', {className:'teacher-fieldset'},
          h('legend', {}, `第 ${index + 1} 項規準`),
          h('div', {className:'teacher-grid teacher-grid--two'},
            group('評分項目', input(`rubricName${index}`, criterion.name, {required:true, maxlength:40})),
            group('占比（%）', input(`rubricWeight${index}`, criterion.weight, {type:'number', required:true, min:1, max:100}))
          ),
          group('評量重點', textarea(`rubricDescription${index}`, criterion.description, {required:true, maxlength:250, rows:2}))
        )
      ));
      formSave(rubric, '儲存評分規準', async fields => {
        const values = current.rubric.map((criterion, index) => ({
          ...criterion, name:String(fields.get(`rubricName${index}`) || '').trim(),
          description:String(fields.get(`rubricDescription${index}`) || '').trim(), weight:Number(fields.get(`rubricWeight${index}`))
        }));
        if (values.reduce((sum, criterion) => sum + criterion.weight, 0) !== 100) throw new Error('五項評分規準占比合計須為 100%。');
        const changed = values.some((criterion, index) => criterion.weight !== current.rubric[index].weight);
        if (changed && data.counts?.reviews && !await confirmIn(shell, '變更規準占比會重新計算已收到的評量與獎項。確定繼續？')) return false;
        await api('setSettings', {rubric:values});
        notify('評分規準已儲存。');
        await refresh();
      });
      return h('div', {className:'teacher-stack'},
        panel('活動階段', phaseForm), panel('活動資料', general),
        panel('成績權重與彙整', grading), panel('五項評分規準', rubric)
      );
    }

    render();
    void refresh();
  }

  window.mountTeacher = mountTeacher;
})();
