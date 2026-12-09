'use strict';
(() => {
  const DEFAULT = {
    school: '新北高中', course: '媒體識讀與資訊策展', title: 'AI 數位素養繪本成果展',
    teacher: '張木嘉老師', subtitle: '用故事傳遞知識，讓創意被看見。', phase: 1, pdfMaxMb: 20
  };
  const phases = ['','作品登錄','展示與評量','評量結算','成果公布'];
  const levelNames = ['待加強','尚可','符合基本要求','表現良好','非常優秀'];
  const topics = ['網路交友','網路交易','網路霸凌','個人資料保護','假訊息辨識','網路沉迷','智慧財產權','其他'];
  const audiences = ['幼兒園','國小低年級','國小中年級','國小高年級','國中','其他'];
  const page = document.querySelector('#content');
  const header = document.querySelector('#site-header');
  const footer = document.querySelector('#site-footer');
  const announcement = document.querySelector('#announcement');
  const scope = window.EXPO_INSTANCE || (location.pathname === '/' ? location.host : location.pathname);
  const storageKey = 'storybook-expo:' + scope + ':';
  const memory = new Map();
  function stored(key) {
    try { return JSON.parse(localStorage.getItem(storageKey + key)) ?? memory.get(key); }
    catch { return memory.get(key); }
  }
  function store(key, value) {
    if (value === undefined) memory.delete(key);
    else memory.set(key, value);
    try {
      if (value === undefined) localStorage.removeItem(storageKey + key);
      else localStorage.setItem(storageKey + key, JSON.stringify(value));
    } catch { /* Preserve in-memory state when browser storage is blocked. */ }
  }
  const state = {
    route: 'home', token: stored('session'), settings: {...DEFAULT}, user: null,
    works: [], awards: [], progress: null, error: '', ready: false,
    filter: 'all', loginTarget: 'gallery', readFrom: 'gallery', work: null, edit: null,
    navigation: 0
  };
  let toastTimer;
  let activeReader;
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false) continue;
      if (key.startsWith('on') && typeof val === 'function') node.addEventListener(key.slice(2).toLowerCase(), val);
      else if (key === 'class') node.className = val;
      else if (key === 'text') node.textContent = val;
      else node.setAttribute(key, val === true ? '' : String(val));
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  const icon = (kind, glyph) => el('span',{class:'ico ' + kind,'aria-hidden':'true'},glyph);
  const button = (label, fn, tone = 'primary', attrs = {}) => el('button',{type:'button',class:'btn ' + tone,onClick:fn,...attrs},label);
  const link = (label, route, cls = '') => el('a',{href:'#'+route,class:cls,onClick:event => { event.preventDefault(); go(route); }},label);
  function notify(message) {
    clearTimeout(toastTimer);
    announcement.textContent = message;
    toastTimer = setTimeout(() => { announcement.textContent = ''; }, 4500);
  }
  function statusBox(message, kind = 'notice') {
    return el('p',{class:kind,role: kind === 'error' ? 'alert' : 'status'},message);
  }
  function identifier() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
  }
  async function api(action, payload = {}) {
    let timer;
    const result = await Promise.race([
      new Promise((resolve,reject) => {
        const failed = () => reject(new Error('網路連線或服務異常，請確認網路後重試。'));
        if (window.ExpoTransport) return Promise.resolve().then(() => window.ExpoTransport(action,payload,state.token || '')).then(resolve,failed);
        if (!window.google?.script?.run) return reject(new Error('目前無法連線。請從正式 Web App 網址開啟系統。'));
        window.google.script.run.withSuccessHandler(resolve).withFailureHandler(failed).rpc(action,payload,state.token || '');
      }),
      new Promise((_,reject) => { timer = setTimeout(() => reject(new Error('連線逾時，請確認網路後重試。')),95000); })
    ]).finally(() => clearTimeout(timer));
    if (!result?.ok) {
      const error = new Error(result?.error?.message || '服務暫時無法處理，請重新送出。');
      error.code = result?.error?.code;
      throw error;
    }
    return result.data;
  }
  function consume(data) {
    state.settings = {...state.settings,...data.settings};
    state.works = data.works || [];
    state.awards = data.awards || [];
    state.progress = data.progress || null;
    state.user = data.user || null;
    document.title = state.settings.title;
  }
  async function refresh() {
    if (state.token) {
      try { consume(await api('me')); return; }
      catch (error) {
        if (!['AUTH','UNAUTHORIZED','SESSION_EXPIRED'].includes(error.code)) throw error;
        state.token = null;
        store('session',undefined);
      }
    }
    consume(await api('bootstrap'));
  }
  function chrome() {
    const s = state.settings;
    const paths = [['home','首頁'],['gallery','線上繪本展覽館'],['register-work','作品登錄'],['tasks','我的評量任務']];
    const navigation = el('nav',{class:'nav','aria-label':'主要導覽'},paths.map(([route,label]) => {
      const item = link(label,route);
      if (state.route === route) item.setAttribute('aria-current','page');
      return item;
    }));
    const brand = link([el('span',{class:'brand-mark'},icon('book')),el('span',{},s.title === DEFAULT.title ? '繪本成果展' : s.title)],'home','brand');
    const controls = el('div',{class:'header-actions'});
    if (state.user) {
      if (state.user.role === 'teacher') controls.append(link('管理後臺','teacher','btn secondary small'));
      controls.append(button('登出',async () => {
        state.token = null; state.user = null; state.progress = null; state.works = []; state.work = null;
        store('session',undefined); go('home'); await loadHome();
      },'secondary small'));
    } else {
      controls.append(link([icon('person','♙'),'學生登入'],'login','btn secondary small'));
    }
    header.replaceChildren(el('header',{class:'topbar'},el('div',{class:'wrap'},brand,navigation,controls)));
    footer.replaceChildren(el('footer',{class:'footer'},el('div',{class:'wrap'},
      el('strong',{},icon('book'),s.school,'・',s.course),
      el('span',{},s.teacher))));
  }
  function shell(title, description, narrow = false) {
    const content = el('div',{class:narrow ? 'narrow' : ''},
      el('header',{class:'page-head'},el('h1',{},title),description && el('p',{},description)));
    page.replaceChildren(el('div',{class:'wrap page'},content));
    return content;
  }
  async function loadHome() {
    try { await refresh(); state.error = ''; }
    catch (error) { state.error = error.message; }
    state.ready = true;
    render();
  }
  function home() {
    const s = state.settings;
    const title = s.title === DEFAULT.title ?
      el('h1',{class:'hero-default'},el('span',{},'AI 數位素養'),el('span',{},'繪本成果展')) : el('h1',{},s.title);
    const hero = el('section',{class:'hero', 'aria-labelledby':'hero-title'},
      el('div',{class:'hero-body'},
        el('span',{class:'phase-pill'},'活動階段・',phases[s.phase] || '載入中'),
        el('span',{class:'classline'},s.school,'｜',s.course),
        title,el('p',{class:'subtitle'},s.subtitle),
        el('div',{class:'row'},
          link([icon('book'),'進入展覽館',' →'],'gallery','btn gold'),
          link('我的評量任務','tasks','btn on-dark'))));
    title.id = 'hero-title';
    const entries = [
      ['register-work','作品登錄',s.phase === 1 ? '登錄創作者與上傳 PDF 繪本' : '作品登錄已關閉','⇧'],
      ['gallery','線上繪本展覽館','翻閱同學創作的數位素養故事',null],
      ['tasks','我的評量任務','查看進度，繼續閱讀與評量','☑'],
      ['teacher','教師管理後臺','管理作品、進度與成果統計','⚙']
    ];
    const area = el('div',{class:'wrap'},hero,
      window.EXPO_PREVIEW && statusBox('操作預覽使用模擬作品與暫存資料。學生試用代碼可在登入頁查看。'),
      state.error && el('div',{class:'actions'},statusBox(state.error,'error'),button('重新連線',loadHome,'secondary')),
      el('section',{class:'home-section'},
        el('div',{class:'section-head'},el('h2',{},'展覽導覽')),
        el('div',{class:'entrances'},entries.map(([route,title,detail,glyph]) =>
          link([el('span',{class:'entry-icon'},glyph ? icon('',glyph) : icon('book')),
            el('span',{class:'arrow','aria-hidden':'true'},'↗'),el('h3',{},title),el('p',{},detail)],route,'entry')))));
    if (s.phase === 4 && state.awards.length) area.append(awardsPanel());
    page.replaceChildren(area);
  }
  function awardsPanel() {
    const panel = el('section',{class:'panel'},el('div',{class:'section-head'},el('h2',{},'成果公布')));
    for (const award of state.awards) {
      const items = award.winners || award.works || [];
      panel.append(el('h3',{},award.label || award.name || award.title),
        el('ul',{class:'list'},items.map(item => el('li',{},
          el('span',{},item.code,' ',item.title,
            Array.isArray(item.creators) && item.creators.length ? ' · ' + item.creators.map(person => person.name || person).join('、') : ''),
          (item.peerCount ?? item.count) !== undefined && el('span',{class:'muted'},'有效互評 ',item.peerCount ?? item.count,' 份')))));
    }
    return panel;
  }
  function inputLabel(label,input) { return el('label',{class:'field'},el('span',{},label),input); }
  function setAlert(container, message, type) { container.replaceChildren(message ? statusBox(message,type) : ''); }
  function loginView(kind = 'student', register = false) {
    const teacher = kind === 'teacher';
    const area = shell(teacher ? '教師管理後臺' : register ? '建立學生身分' : '學生登入',
      teacher ? '請輸入教師管理代碼。' : register ? '使用老師核發的個人代碼建立身分。' : '使用老師核發的個人代碼，跨裝置恢復評量進度。',true);
    const code = el('input',{type:'password',name:'code',required:true,maxlength:180,autocomplete:'off',placeholder:teacher ? '教師管理代碼' : '個人登入代碼'});
    const cls = el('input',{required:true,maxlength:40,autocomplete:'off'});
    const seat = el('input',{required:true,maxlength:12,autocomplete:'off',inputmode:'numeric'});
    const name = el('input',{required:true,maxlength:50,autocomplete:'name'});
    const groupInput = el('input',{required:true,maxlength:60,autocomplete:'off'});
    const groupMode = el('select',{},el('option',{value:'join'},'加入既有小組'),el('option',{value:'new'},'建立新小組'));
    const groupLabel = el('span',{},'小組加入代碼');
    groupMode.addEventListener('change',() => {groupInput.value = ''; groupLabel.textContent = groupMode.value === 'new' ? '新小組名稱' : '小組加入代碼';});
    const status = el('div');
    const send = el('button',{type:'submit',class:'btn'},register ? '建立並登入' : '登入');
    const form = el('form',{class:'panel'},
      window.EXPO_PREVIEW && !teacher && !register && statusBox('學生試用代碼 '+window.EXPO_PREVIEW.studentCode),
      inputLabel(teacher ? '教師管理代碼' : '個人登入代碼',code),
      register && [el('div',{class:'form-grid'},inputLabel('班級',cls),inputLabel('座號',seat)),
        inputLabel('姓名',name),inputLabel('小組方式',groupMode),el('label',{class:'field'},groupLabel,groupInput)],
      status,el('div',{class:'actions'},send,
        !teacher && !register && state.settings.phase === 1 && link('首次使用，建立身分','register-student','btn secondary'),
        !teacher && register && link('已有身分，返回登入','login','btn secondary')));
    form.addEventListener('submit',async event => {
      event.preventDefault();
      send.disabled = true;
      setAlert(status,'驗證中…');
      try {
        const details = register ? {className:cls.value,seat:seat.value,name:name.value,
          [groupMode.value === 'new' ? 'groupName' : 'groupCode']:groupInput.value} : {kind};
        const result = await api(register ? 'register' : 'login',{code:code.value,...details});
        state.token = result.token;
        store('session',result.token);
        state.user = result.user;
        await refresh();
        const target = teacher ? 'teacher' : state.loginTarget;
        state.loginTarget = 'gallery';
        go(target);
      } catch (error) { setAlert(status,error.message,'error'); }
      finally { send.disabled = false; }
    });
    area.append(form);
  }
  function needStudent(route) {
    if (state.user?.role === 'student') return true;
    state.loginTarget = route;
    if (state.user?.role === 'teacher') {
      shell('學生功能','目前使用教師身分。請登出後以學生代碼登入。',true);
    } else loginView();
    return false;
  }
  function gallery() {
    const area = shell('線上繪本展覽館','挑選一本繪本，翻開同學的創意故事。');
    if (state.error) area.append(statusBox(state.error,'error'),button('重新連線',loadHome,'secondary'));
    const logged = state.user?.role === 'student';
    if (logged) {
      const options = [['all','全部作品'],['todo','尚未評量'],['done','已完成評量']];
      area.append(el('div',{class:'actions filters','aria-label':'依評量狀態篩選'},options.map(([id,label]) =>
        button(label,() => { state.filter = id; gallery(); },'secondary',{'aria-pressed':String(state.filter === id)}))));
    }
    const works = state.works.filter(w => !logged || state.filter === 'all' || w.completed === (state.filter === 'done'));
    const grid = el('div',{class:'gallery-grid'},works.map(work => {
      const cover = el('div',{class:'cover'},icon('book'));
      if (work.hasCover || work.coverUrl) queueCover(cover,work);
      const card = el('article',{class:'book-card'},cover,
        el('div',{class:'card-content'},el('div',{class:'row'},el('span',{class:'chip'},work.code),
          logged && el('span',{class:work.completed ? 'chip done' : 'chip'},work.completed ? '✓ 已完成' : '尚未評量')),
          el('h2',{},work.title),el('p',{class:'muted'},work.topic,'・',work.audience),
          button('閱讀繪本',() => openWork(work,'gallery'),'secondary small')));
      return card;
    }));
    area.append(works.length ? grid : el('div',{class:'panel'},state.ready ? '目前沒有符合條件的作品。' : '展覽作品載入中…'));
    if (state.settings.phase === 4 && state.awards.length) area.append(awardsPanel());
  }
  const coverJobs = [];
  let pendingCovers = 0;
  const coverObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      coverObserver.unobserve(entry.target);
      coverJobs.push([entry.target,entry.target.expoWork]); runCovers();
    }
  },{rootMargin:'130px'}) : null;
  function queueCover(node,work) {
    node.expoWork = work;
    if (coverObserver) coverObserver.observe(node);
    else {coverJobs.push([node,work]); runCovers();}
  }
  function runCovers() {
    while (pendingCovers < 3 && coverJobs.length) {
      const [node,work] = coverJobs.shift();
      if (!node.isConnected) continue;
      pendingCovers++;
      Promise.resolve(work.coverUrl || window.BookPDF?.cover(api,work)).then(src => {
        if (src) node.replaceChildren(el('img',{src,alt:'',decoding:'async'}));
      }).catch(() => {}).finally(() => {pendingCovers--;runCovers();});
    }
  }
  function tasks() {
    if (!needStudent('tasks')) return;
    const area = shell('我的評量任務','每位同學都要完成每一件正式作品的評量。');
    const p = state.progress || {total:state.works.length,completed:state.works.filter(w => w.completed).length};
    const missing = state.works.filter(w => !w.completed);
    const done = p.completed || 0;
    const percent = p.percent ?? (p.total ? Math.round(done / p.total * 100) : 0);
    area.append(el('section',{class:'panel'},
      el('h2',{},'已完成 ',done,'／',p.total,' 件作品評量'),
      el('progress',{class:'progress',value:done,max:p.total || 1,'aria-label':'評量完成進度'}),
      el('p',{},'完成進度 ',percent,'%・尚有 ',p.remaining ?? missing.length,' 件未評量'),
      missing.length && el('div',{class:'actions'},button(state.settings.phase === 2 ? '繼續評量' : '閱讀下一件作品',() => openWork(missing[0],'tasks'))),
      !missing.length && p.total > 0 && statusBox('恭喜你完成本次成果展的所有評量任務！','success'),
      state.settings.phase !== 2 && statusBox(state.settings.phase === 1 ? '正式評量尚未開放。' : '本次評量已截止。')));
    if (missing.length) area.append(el('section',{class:'panel'},el('h2',{},'尚未評量的作品'),el('ul',{class:'list'},missing.map(w =>
      el('li',{},el('span',{},el('strong',{},w.code),' ',w.title),button('閱讀',() => openWork(w,'tasks'),'secondary small'))))));
  }
  function openWork(work, from) {
    state.work = work;
    state.readFrom = from;
    if (!state.user && state.settings.phase !== 4) {
      state.loginTarget = 'reader'; go('login'); return;
    }
    go('reader');
  }
  function reader() {
    const work = state.work;
    if (!work) { go('gallery'); return; }
    const root = el('div',{class:'wrap page'});
    page.replaceChildren(root);
    if (!window.BookPDF) { root.append(statusBox('閱讀器載入失敗，請重新整理。','error')); return; }
    activeReader = window.BookPDF.open({api,work,root,onBack:() => go(state.readFrom),onReview:() => go('review'),
      canReview:state.user?.role === 'student' && state.settings.phase === 2});
  }
  function scoreForm({rubric,initial = {},onChange = () => {},onSubmit,teacher = false,disabled = false}) {
    const selected = Array.from({length:5},(_,i) => initial.ratings?.[i] || 0);
    const feedback = el('textarea',{rows:4,maxlength:1500,placeholder:teacher ? '輸入教師意見' : '我覺得這本繪本……',disabled},initial.feedback || '');
    const status = el('div');
    const submit = el('button',{type:'submit',class:'btn',disabled},teacher ? '儲存教師評分' : '送出評量');
    const form = el('form',{},rubric.map((row,i) => el('fieldset',{class:'score-item',disabled},
      el('legend',{},row.name,'（',row.weight,'%）'),el('p',{},row.description),
      el('div',{class:'score-options'},levelNames.map((label,n) =>
        el('label',{class:'score-option'},el('input',{type:'radio',name:'score'+i,value:n+1,checked:selected[i] === n+1,
          'aria-label':(n+1)+' 分 '+label,onChange:() => { selected[i] = n+1; changed(); }}),
          el('strong',{},n+1),el('span',{},label)))))),
      el('div',{class:'panel'},
        el('label',{class:'field'},el('span',{},teacher ? '教師意見（選填）' : '給作者的建議（選填）'),
          !teacher && el('span',{class:'muted'},'你可以分享欣賞這本繪本的地方，或提出具體的改善建議。'),feedback),
        status, submit));
    function values() { return {ratings:[...selected],feedback:feedback.value}; }
    function changed() { onChange(values()); }
    feedback.addEventListener('input',changed);
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (selected.some(n => !n)) { setAlert(status,'請完成所有必填評分。','error'); return; }
      submit.disabled = true;
      const fields = form.querySelectorAll('fieldset,textarea');
      for (const field of fields) field.disabled = true;
      setAlert(status,'儲存中…');
      try {
        await onSubmit(values());
        setAlert(status,'評量已成功儲存。','success');
      } catch (error) {
        setAlert(status,error.message + ' 畫面上的內容已保留，可以重新送出。','error');
      } finally {
        submit.disabled = false;
        for (const field of fields) field.disabled = false;
      }
    });
    return form;
  }
  async function review() {
    const work = state.work;
    if (!work || !needStudent('tasks')) return;
    const area = shell('繪本評量',work.code + '・' + work.title,true);
    const back = button('返回繪本',() => go('reader'),'secondary');
    area.append(el('div',{class:'actions'},back));
    if (state.settings.phase !== 2) {
      area.append(statusBox(state.settings.phase === 1 ? '目前尚未開放評量。' : '評量已截止。'));
      return;
    }
    const loading = statusBox('讀取評量紀錄中…');
    area.append(loading);
    const draftKey = 'review:' + state.user.id + ':' + work.id;
    try {
      const record = await api('getReview',{workId:work.id});
      if (!area.isConnected) return;
      loading.remove();
      const savedDraft = stored(draftKey);
      const prior = savedDraft || record || {};
      let requestId = savedDraft?.requestId || identifier();
      let baseRevision = savedDraft?.baseRevision ?? Number(record?.revision || 0);
      const completion = el('div');
      const form = scoreForm({rubric:state.settings.rubric,initial:prior,onChange:data => {
          requestId = identifier();
          store(draftKey,{...data,requestId,baseRevision});
        },onSubmit:async data => {
          store(draftKey,{...data,requestId,baseRevision});
          let result;
          try { result = await api('saveReview',{...data,workId:work.id,requestId,baseRevision}); }
          catch (error) {
            if (error.code === 'CONFLICT') {
              const latest = await api('getReview',{workId:work.id});
              baseRevision = Number(latest?.revision || 0);
              requestId = identifier();
              store(draftKey,{...data,requestId,baseRevision});
              throw new Error('這筆評量剛在另一個畫面儲存。再次送出會用目前的內容更新。');
            }
            throw error;
          }
          store(draftKey,undefined);
          baseRevision = Number(result.review?.revision || 0);
          requestId = identifier();
          work.completed = true;
          state.works = state.works.map(item => item.id === work.id ? {...item,completed:true} : item);
          state.progress = result.progress || state.progress;
          const next = state.works.find(item => !item.completed);
          completion.replaceChildren(statusBox('已完成這件作品的評量。','success'),
            el('div',{class:'actions'},button('返回展覽館',() => go('gallery'),'secondary'),
              next ? button('閱讀下一件尚未評量作品',() => openWork(next,'tasks')) : button('查看評量進度',() => go('tasks'))));
          completion.scrollIntoView({block:'nearest'});
          notify('評量已儲存');
        }});
      area.append(form,completion);
    } catch (error) {
      if (!area.isConnected) return;
      loading.replaceWith(statusBox(error.message,'error'),button('重新讀取',review,'secondary'));
    }
  }
  function preset(label, options, value = '') {
    const defaultValue = options.includes(value) ? value : value ? 'custom' : '';
    const select = el('select',{required:true},el('option',{value:''},'請選擇'),
      options.map(item => el('option',{value:item},item)),el('option',{value:'custom'},'自行輸入'));
    select.value = defaultValue;
    const custom = el('input',{maxlength:80,'aria-label':'自訂'+label,placeholder:'輸入'+label,value:defaultValue === 'custom' ? value : '',hidden:defaultValue !== 'custom'});
    custom.required = defaultValue === 'custom';
    select.addEventListener('change',() => {
      custom.hidden = select.value !== 'custom'; custom.required = !custom.hidden;
      if (!custom.hidden) custom.focus();
    });
    return {field:el('div',{},inputLabel(label,select),custom),
      value:() => select.value === 'custom' ? custom.value : select.value};
  }
  async function workEntry() {
    if (state.settings.phase !== 1) { shell('作品登錄','目前尚未開放作品登錄。',true); return; }
    if (!needStudent('register-work')) return;
    const area = shell('作品登錄','勾選實際參與創作的組員，並上傳整本繪本的 PDF。',true);
    const wait = statusBox('讀取小組資料中…');
    area.append(wait);
    let roster;
    try { roster = await api('roster'); }
    catch (error) {
      if (area.isConnected) wait.replaceWith(statusBox(error.message,'error'),button('重新讀取',workEntry,'secondary'));
      return;
    }
    if (!area.isConnected) return;
    wait.remove();
    area.append(el('section',{class:'panel'},
      el('h2',{},roster.group.name),
      el('p',{class:'muted'},'小組加入代碼 ',el('strong',{},roster.group.code),'。組員使用自己的個人代碼建立身分後，再加入本組。'),
      roster.works.length && el('ul',{class:'list'},roster.works.map(item =>
        el('li',{},el('span',{},item.code,'・',item.title),button('編輯',() => {state.edit = item; workEntry();},'secondary small'))))));
    const edit = state.edit;
    const title = el('input',{required:true,maxlength:120,value:edit?.title || ''});
    const topic = preset('數位素養主題',topics,edit?.topic);
    const audience = preset('預計閱讀對象',audiences,edit?.audience);
    const creators = el('fieldset',{},el('legend',{},'實際參與創作的組員'),roster.members.map(member =>
      el('label',{class:'check'},el('input',{type:'checkbox',value:member.id,checked:edit?.creatorIds?.includes(member.id)}),member.seat,' ',member.name)));
    const file = el('input',{type:'file',accept:'application/pdf,.pdf',required:!edit});
    const preview = el('div',{class:'file-preview'});
    const status = el('div');
    const bar = el('progress',{class:'progress',value:0,max:100,hidden:true,'aria-label':'PDF 上傳進度'});
    const submit = el('button',{type:'submit',class:'btn'},edit ? '儲存作品修改' : '上傳並登錄作品');
    const form = el('form',{class:'panel'},el('h2',{},edit ? '編輯作品 '+edit.code : '新增繪本'),
      inputLabel('繪本名稱',title),el('div',{class:'form-grid'},topic.field,audience.field),
      creators,inputLabel(edit ? '更換 PDF（選填）' : 'PDF 繪本檔案',file),
      el('p',{class:'muted'},'上限 ',state.settings.pdfMaxMb,' MB'),
      preview,bar,status,el('div',{class:'actions'},submit,
        edit && button('取消編輯',() => {state.edit = null; workEntry();},'secondary')));
    let prepared, requestId = identifier(), receipt, pendingFile = 0;
    file.addEventListener('change',async () => {
      const revision = ++pendingFile;
      if (prepared) void window.BookPDF.abortUpload(api,prepared).catch(() => {});
      prepared = undefined; receipt = undefined; requestId = identifier();
      preview.replaceChildren(); bar.hidden = true; setAlert(status,'');
      if (!file.files.length) { submit.disabled = false; return; }
      submit.disabled = true;
      setAlert(status,'正在檢查 PDF 並產生封面…');
      try {
        const doc = await window.BookPDF.prepare(file.files[0],state.settings.pdfMaxMb);
        if (revision !== pendingFile) return;
        prepared = doc;
        preview.replaceChildren(doc.coverUrl && el('img',{src:doc.coverUrl,alt:'PDF 第一頁預覽'}),
          el('div',{},el('strong',{},doc.file.name),el('p',{class:'muted'},(doc.file.size / 1048576).toFixed(2),' MB・',doc.pages,' 頁')));
        setAlert(status,doc.coverUrl ? 'PDF 檢查完成。' : 'PDF 檢查完成，將使用預設封面。','success');
      } catch (error) {
        if (revision === pendingFile) setAlert(status,error.message || '無法讀取 PDF，請重新選擇。','error');
      } finally { if (revision === pendingFile) submit.disabled = false; }
    });
    form.addEventListener('submit',async event => {
      event.preventDefault();
      const creatorIds = Array.from(creators.querySelectorAll(':checked'),input => input.value);
      if (!creatorIds.length) { setAlert(status,'請至少勾選一位實際創作者。','error'); return; }
      if ((!edit || file.files.length) && !prepared) { setAlert(status,'請選擇並確認有效的 PDF。','error'); return; }
      submit.disabled = true; file.disabled = true;
      try {
        if (prepared && !receipt) {
          bar.hidden = false; bar.value = 0;
          setAlert(status,'正在上傳 PDF，請保持這個頁面開啟。');
          receipt = await window.BookPDF.upload(api,prepared,{requestId,workId:edit?.id,onProgress:(percent) => {
            bar.value = percent;
          }});
        }
        setAlert(status,'正在儲存作品資料…');
        const result = await api('saveWork',{requestId,id:edit?.id,title:title.value,topic:topic.value(),audience:audience.value(),
          creatorIds,...(receipt ? {pdfReceipt:receipt.uploadId || receipt.pdfReceipt || receipt} : {})});
        notify('作品已成功儲存' + (result?.code ? '・' + result.code : ''));
        state.edit = null;
        try { await refresh(); } catch { /* The save already succeeded. */ }
        if (state.route === 'register-work') workEntry();
      } catch (error) {
        setAlert(status,error.message + ' 您可以保留所選檔案並重新送出。','error');
      } finally { submit.disabled = false; file.disabled = false; }
    });
    area.append(form);
  }
  function teacher() {
    if (state.user?.role !== 'teacher') {
      if (state.user) shell('教師管理後臺','請先登出學生身分，再使用教師代碼登入。',true);
      else loginView('teacher');
      return;
    }
    const area = shell('教師管理後臺',state.settings.title);
    if (!window.mountTeacher) { area.append(statusBox('教師介面載入失敗，請重新整理。','error')); return; }
    window.mountTeacher(area,{api,openReader:work => openWork(work,'teacher'),
      onSettings:settings => {state.settings = {...state.settings,...settings}; chrome();},notify});
  }
  function render() {
    chrome();
    const views = {home,gallery,tasks,teacher,reader,review,'register-work':workEntry,
      login:() => loginView(),'register-student':() => state.settings.phase === 1 ? loginView('student',true) :
        shell('學生身分登錄','目前尚未開放建立學生身分。',true)};
    (views[state.route] || home)();
  }
  function go(route) {
    activeReader?.close();
    activeReader = undefined;
    state.route = route;
    state.navigation++;
    render();
    window.scrollTo(0,0);
    page.focus({preventScroll:true});
  }
  window.Expo = {el,button,scoreForm,api,notify};
  render();
  loadHome();
})();
