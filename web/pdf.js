(() => {
  'use strict';

  const pdfAssets = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/';
  const readChunk = 512 * 1024;
  const rangeAlignment = 256 * 1024;
  const states = new WeakMap();
  let runtimePromise;

  function runtime() {
    if (!runtimePromise) {
      runtimePromise = Promise.resolve(window.BookPdfRuntime?.module ||
        import(pdfAssets + 'legacy/build/pdf.min.mjs')).then(pdf => {
        pdf.GlobalWorkerOptions.workerSrc = window.BookPdfRuntime?.workerSrc ||
          pdfAssets + 'legacy/build/pdf.worker.min.mjs';
        return pdf;
      }).catch(() => {
        runtimePromise = null;
        throw new Error('目前無法載入 PDF 閱讀工具，請確認網路連線後重試。');
      });
    }
    return runtimePromise;
  }

  function options(source) {
    return {
      ...source,
      cMapUrl: pdfAssets + 'cmaps/',
      standardFontDataUrl: pdfAssets + 'standard_fonts/',
      wasmUrl: pdfAssets + 'wasm/',
      iccUrl: pdfAssets + 'iccs/',
      isEvalSupported: false,
      enableXfa: false,
      canvasMaxAreaInBytes: 24_000_000,
      stopAtErrors: true
    };
  }

  function decode(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function encode(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let start = 0; start < bytes.length; start += 8192) {
      binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
    }
    return btoa(binary);
  }

  async function thumbnail(document) {
    const page = await document.getPage(1);
    const size = page.getViewport({scale:1});
    const scale = Math.min(560 / size.width, 640 / size.height, 2);
    const viewport = page.getViewport({scale});
    const canvas = window.document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    try {
      await page.render({canvas, viewport, background:'#ffffff'}).promise;
      const url = canvas.toDataURL('image/jpeg', 0.76);
      if (!url.startsWith('data:image/jpeg;base64,')) return {coverUrl:'', cover:''};
      return {coverUrl:url, cover:url.split(',')[1]};
    } finally {
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  }

  async function prepare(file, maxMb = 20) {
    if (!file || !Number.isFinite(file.size)) throw new Error('請選擇一份 PDF 繪本檔案。');
    if (file.size > maxMb * 1024 * 1024) throw new Error(`PDF 超過 ${maxMb} MB，請改選較小的檔案。`);
    const header = await file.slice(0, 12).text();
    if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(header)) {
      throw new Error('所選檔案不是有效的 PDF。');
    }
    const pdf = await runtime();
    let task;
    try {
      task = pdf.getDocument(options({data: new Uint8Array(await file.arrayBuffer())}));
      const document = await task.promise;
      if (!document.numPages) throw new Error('缺少可閱讀的頁面。');
      let image = {coverUrl:'', cover:''};
      try { image = await thumbnail(document); } catch (_) { /* Use the built-in cover. */ }
      return {file, pages:document.numPages, ...image};
    } catch (error) {
      if (error?.name === 'PasswordException') {
        throw new Error('這份 PDF 需要密碼，請匯出可直接開啟的版本後重新選擇。');
      }
      throw new Error('無法讀取這份 PDF，請確認檔案完整並重新匯出後再試。');
    } finally {
      if (task) await task.destroy().catch(() => {});
    }
  }

  function requestId() {
    if (window.crypto.randomUUID) return window.crypto.randomUUID();
    return Array.from(window.crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
  }

  function briefWait(attempt) {
    return new Promise(resolve => setTimeout(resolve, 300 + attempt * 420 + Math.random() * 200));
  }

  async function rpcRetry(api, action, payload) {
    const transient = new Set(['NETWORK', 'DRIVE_NETWORK', 'DRIVE_BUSY', 'BUSY', 'TIMEOUT']);
    for (let attempt = 0; ; attempt += 1) {
      try { return await api(action, payload); }
      catch (error) {
        if (attempt >= 2 || (error.code && !transient.has(error.code))) throw error;
        await briefWait(attempt);
      }
    }
  }

  async function upload(api, prepared, uploadOptions = {}) {
    const {file, pages, cover} = prepared;
    let state = states.get(prepared);
    if (!state) {
      state = {id:uploadOptions.requestId || requestId(), busy:false};
      states.set(prepared, state);
    }
    if (state.busy) throw new Error('這份 PDF 正在上傳，請稍候。');
    const report = uploadOptions.onProgress || (() => {});
    state.busy = true;
    try {
      report(0);
      for (let attempt = 0; ; attempt += 1) {
        try {
          const begin = await rpcRetry(api, 'pdfBegin', {
            requestId:state.id,
            size:file.size,
            pages,
            originalName:file.name,
            workId:uploadOptions.workId || ''
          });
          let offset = begin.offset;
          while (offset < file.size) {
            const end = Math.min(file.size, offset + begin.chunkSize);
            const data = encode(await file.slice(offset, end).arrayBuffer());
            const result = await rpcRetry(api, 'pdfChunk', {uploadId:begin.uploadId, offset, data});
            if (!Number.isInteger(result.offset) || result.offset <= offset || result.offset > file.size) {
              throw new Error('PDF 上傳進度未更新，請保留目前選擇並重試。');
            }
            offset = result.offset;
            report(Math.min(97, Math.round(offset / file.size * 97)));
          }
          const result = await rpcRetry(api, 'pdfFinish', {uploadId:begin.uploadId, cover});
          report(100);
          return result;
        } catch (error) {
          if (attempt || error.code !== 'UPLOAD_EXPIRED') throw error;
          await api('pdfAbort', {uploadId:state.id}).catch(() => {});
          state.id = requestId();
        }
      }
    } finally {
      state.busy = false;
    }
  }

  async function abortUpload(api, prepared) {
    const state = states.get(prepared);
    if (state && !state.busy) {
      await api('pdfAbort', {uploadId:state.id});
      states.delete(prepared);
    }
  }

  function fileRef(work) {
    return typeof work === 'string' ? {workId:work} : {workId:work.id, version:work.version ?? null};
  }

  async function cover(api, work) {
    return (await api('pdfCover', fileRef(work))).url || '';
  }

  async function readSpan(api, work, start, end) {
    const bytes = new Uint8Array(end - start);
    for (let from = start; from < end; from += readChunk) {
      const to = Math.min(end, from + readChunk);
      const response = await rpcRetry(api, 'pdfRead', {...fileRef(work), start:from, end:to});
      const chunk = decode(response.data);
      if (response.start !== from || response.end !== to || chunk.length !== to - from ||
          Number(response.total) !== Number(work.bytes)) {
        throw new Error('PDF 資料未完整送達，請重新開啟作品。');
      }
      bytes.set(chunk, from - start);
    }
    return bytes;
  }

  async function readingTask(api, work, onFailure) {
    const pdf = await runtime();
    const size = Number(work.bytes);
    if (!(size > 0)) throw new Error('這件作品尚未有可閱讀的 PDF。');
    const initial = await readSpan(api, work, 0, Math.min(size, rangeAlignment));
    if (initial.length === size) return pdf.getDocument(options({data:initial}));
    class PrivatePdfTransport extends pdf.PDFDataRangeTransport {
      active = true;
      queue = Promise.resolve();

      requestDataRange(begin, end) {
        this.queue = this.queue.then(async () => {
          if (!this.active) return;
          const data = await readSpan(api, work, begin, end);
          if (this.active) this.onDataRange(begin, data);
        }).catch(error => {
          if (!this.active) return;
          this.active = false;
          onFailure(error);
        });
      }

      abort() {
        this.active = false;
      }
    }

    return pdf.getDocument(options({
      range:new PrivatePdfTransport(size, initial),
      rangeChunkSize:rangeAlignment,
      disableAutoFetch:true,
      disableStream:true
    }));
  }

  async function fetchBook(api, work, onProgress) {
    const size = Number(work.bytes);
    if (!(size > 0)) throw new Error('這件作品尚未有可閱讀的 PDF。');
    const chunks = [];
    for (let start = 0; start < size; start += readChunk) {
      const end = Math.min(size, start + readChunk);
      chunks.push(await readSpan(api, work, start, end));
      if (onProgress) onProgress(Math.round(end / size * 100));
    }
    return new Blob(chunks, {type:'application/pdf'});
  }

  function makeDownload(blob, name, text) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    link.target = '_blank';
    link.rel = 'noopener';
    link.className = 'btn secondary';
    link.textContent = text;
    return {link, release:() => URL.revokeObjectURL(url)};
  }

  async function download(api, work) {
    const blob = await fetchBook(api, work);
    const {link, release} = makeDownload(blob, work.originalName || work.code + '.pdf', '下載 PDF');
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(release, 60_000);
  }

  async function regenerate(api, work) {
    let task;
    try {
      let rejectReader;
      const transportFailure = new Promise((resolve, reject) => { rejectReader = reject; });
      task = await readingTask(api, work, rejectReader);
      const document = await Promise.race([task.promise, transportFailure]);
      const image = await Promise.race([thumbnail(document), transportFailure]);
      if (!image.cover) throw new Error('無法重新擷取這份 PDF 的封面。');
      return await api('pdfReplaceCover', {...fileRef(work), cover:image.cover});
    } finally {
      if (task) await task.destroy().catch(() => {});
    }
  }

  function node(tag, attributes = {}, ...parts) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    element.append(...parts);
    return element;
  }

  function button(text, handler, style = 'secondary') {
    const element = node('button', {type:'button', class:`btn ${style}`}, text);
    element.addEventListener('click', handler);
    return element;
  }

  function rememberedPage(work) {
    try { return Number(sessionStorage.getItem(`expo.pdf.page.${work.id}.${work.version}`)) || 1; }
    catch (_) { return 1; }
  }

  function rememberPage(work, page) {
    try { sessionStorage.setItem(`expo.pdf.page.${work.id}.${work.version}`, String(page)); }
    catch (_) { /* Reading is available without browser storage. */ }
  }

  function open({api, work, root, onBack, onReview, canReview = false}) {
    let documentProxy;
    let loadingTask;
    let alive = true;
    let page = rememberedPage(work);
    let zoom = 1;
    let dual = false;
    let renderPass = 0;
    let loadPass = 0;
    let renderTasks = [];
    let releaseBlob;
    let resizeFrame = 0;
    let lastWidth = 0;
    let displayingFallback = false;
    const shell = node('section', {class:'book-pdf'});
    const viewport = node('div', {class:'book-pdf__viewport', tabindex:'0', 'aria-label':'繪本頁面'});
    const spread = node('div', {class:'book-pdf__spread'});
    viewport.append(spread);
    const status = node('p', {class:'book-pdf__status', 'aria-live':'polite'}, '正在開啟 PDF…');
    const pageField = node('input', {type:'number', inputmode:'numeric', min:'1', 'aria-label':'跳至指定頁碼'});
    const pagesLabel = node('span', {class:'book-pdf__pages'}, '／— 頁');
    const pageControls = node('form', {class:'book-pdf__pagination'}, pageField, pagesLabel,
      node('button', {type:'submit', class:'btn ghost'}, '跳頁'));
    const hasDual = window.matchMedia('(min-width: 760px)');
    const actualDual = () => dual && hasDual.matches;
    const move = (step) => changePage(page + step * (actualDual() ? 2 : 1));
    const back = button('返回展覽館', () => { close(); onBack?.(); }, 'ghost');
    const review = button('開始評量', () => { close(); onReview?.(); }, 'gold');
    review.hidden = !canReview;
    const previous = button('上一頁', () => move(-1));
    const next = button('下一頁', () => move(1));
    const zoomLabel = node('output', {class:'book-pdf__zoom'}, '100%');
    const zoomOut = button('−', () => changeZoom(-0.25));
    const zoomIn = button('＋', () => changeZoom(0.25));
    zoomOut.setAttribute('aria-label', '縮小');
    zoomIn.setAttribute('aria-label', '放大');
    const mode = button('切換雙頁', () => {
      dual = !dual;
      mode.textContent = dual ? '切換單頁' : '切換雙頁';
      render();
    }, 'ghost');
    const full = button('全螢幕', async () => {
      try {
        if (document.fullscreenElement === shell) await document.exitFullscreen();
        else await shell.requestFullscreen();
      } catch (_) {
        status.textContent = '此裝置目前無法切換全螢幕。';
      }
    }, 'ghost');
    full.hidden = !(document.fullscreenEnabled && shell.requestFullscreen);
    shell.addEventListener('fullscreenchange', () => {
      full.textContent = document.fullscreenElement === shell ? '離開全螢幕' : '全螢幕';
    });
    const retry = button('重新載入 PDF', () => load());
    const fallback = button('使用裝置的 PDF 閱讀器', async () => {
      fallback.disabled = true;
      displayingFallback = true;
      try {
        const blob = await fetchBook(api, work, percent => {
          if (alive) status.textContent = `讀取檔案中… ${percent}%`;
        });
        if (!alive) return;
        releaseBlob?.();
        const prepared = makeDownload(blob, work.code + '.pdf', '開啟 PDF 檔案');
        prepared.link.removeAttribute('download');
        releaseBlob = prepared.release;
        fallbackArea.replaceChildren(prepared.link);
        status.textContent = 'PDF 已準備完成，可開啟裝置內建閱讀器。';
      } catch (error) {
        if (alive) status.textContent = error.message || 'PDF 下載失敗，請重試。';
        displayingFallback = false;
      } finally {
        fallback.disabled = false;
      }
    }, 'ghost');
    const fallbackArea = node('div', {class:'book-pdf__fallback'}, fallback);
    const available = node('div', {class:'book-pdf__recovery'}, retry, fallbackArea);
    const toolbar = node('div', {class:'book-pdf__toolbar'},
      node('div', {class:'book-pdf__tools'}, previous, pageControls, next),
      node('div', {class:'book-pdf__tools'}, zoomOut, zoomLabel, zoomIn, mode, full));
    const controls = [previous, next, pageField, zoomOut, zoomIn, mode];
    shell.append(
      node('div', {class:'book-pdf__heading'},
        back,
        node('div', {class:'book-pdf__identity'}, node('span', {class:'chip'}, work.code), node('h1', {}, work.title)),
        review),
      toolbar, viewport, status, available);
    root.replaceChildren(shell);

    function close() {
      if (!alive) return;
      alive = false;
      renderPass += 1;
      loadPass += 1;
      observer?.disconnect();
      cancelAnimationFrame(resizeFrame);
      renderTasks.forEach(task => task.cancel());
      loadingTask?.destroy().catch(() => {});
      spread.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 0; });
      releaseBlob?.();
    }

    function showError(error) {
      if (!alive) return;
      documentProxy = null;
      renderPass += 1;
      renderTasks.forEach(task => task.cancel());
      renderTasks = [];
      loadingTask?.destroy().catch(() => {});
      status.textContent = error?.code ? error.message :
        '內建閱讀器無法開啟這份 PDF，請重試或使用裝置的 PDF 閱讀器。';
      retry.hidden = false;
      viewport.hidden = true;
      controls.forEach(control => { control.disabled = true; });
    }

    function changePage(nextPage) {
      if (!documentProxy || !Number.isFinite(nextPage)) return;
      page = Math.max(1, Math.min(documentProxy.numPages, Math.trunc(nextPage)));
      rememberPage(work, page);
      viewport.scrollTo({top:0, left:0});
      render();
    }

    function changeZoom(change) {
      if (!documentProxy) return;
      zoom = Math.max(0.75, Math.min(2.5, zoom + change));
      zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
      render();
    }

    pageControls.addEventListener('submit', event => {
      event.preventDefault();
      changePage(Number(pageField.value));
    });
    viewport.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' && page > 1) {
        event.preventDefault();
        move(-1);
      } else if (event.key === 'ArrowRight' && page < (documentProxy?.numPages || 1)) {
        event.preventDefault();
        move(1);
      }
    });

    async function render() {
      if (!documentProxy || !alive) return;
      const pass = ++renderPass;
      renderTasks.forEach(task => task.cancel());
      renderTasks = [];
      const pages = [page];
      if (actualDual() && page + 1 <= documentProxy.numPages) pages.push(page + 1);
      pageField.value = String(page);
      pageField.max = String(documentProxy.numPages);
      pagesLabel.textContent = `／${documentProxy.numPages} 頁`;
      previous.disabled = page <= 1;
      next.disabled = pages.at(-1) >= documentProxy.numPages;
      zoomOut.disabled = zoom <= 0.75;
      zoomIn.disabled = zoom >= 2.5;
      if (!displayingFallback) status.textContent = pages.length === 2 ? `正在顯示第 ${page}–${page + 1} 頁…` : `正在顯示第 ${page} 頁…`;
      try {
        const sourcePages = await Promise.all(pages.map(number => documentProxy.getPage(number)));
        if (pass !== renderPass || !alive) return;
        spread.querySelectorAll('canvas').forEach(canvas => { canvas.width = canvas.height = 0; });
        spread.replaceChildren();
        const availableWidth = Math.max(150, viewport.clientWidth - 32 - (pages.length - 1) * 10);
        const maxCssHeight = Math.max(390, window.innerHeight - 180);
        const scaleLimit = Math.min(1, 2.5 / Math.max(1, window.devicePixelRatio));
        sourcePages.forEach((source, index) => {
          const raw = source.getViewport({scale:1});
          const fit = Math.min(availableWidth / pages.length / raw.width, maxCssHeight / raw.height);
          const scale = fit * zoom;
          const css = source.getViewport({scale});
          const pixels = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (css.width * css.height))) * scaleLimit;
          const projection = source.getViewport({scale:scale * pixels});
          const canvas = node('canvas', {class:'book-pdf__page', role:'img', 'aria-label':`繪本第 ${pages[index]} 頁`});
          canvas.width = Math.max(1, Math.floor(projection.width));
          canvas.height = Math.max(1, Math.floor(projection.height));
          canvas.style.width = Math.round(css.width) + 'px';
          canvas.style.height = Math.round(css.height) + 'px';
          spread.append(canvas);
          renderTasks.push(source.render({canvas, viewport:projection, background:'#ffffff'}));
        });
        await Promise.all(renderTasks.map(task => task.promise));
        if (pass !== renderPass || !alive) return;
        if (!displayingFallback) status.textContent = pages.length === 2 ? `第 ${page}–${page + 1} 頁` : `第 ${page} 頁`;
      } catch (error) {
        if (pass === renderPass && alive && error?.name !== 'RenderingCancelledException') showError(error);
      }
    }

    async function load() {
      const pass = ++loadPass;
      retry.hidden = true;
      viewport.hidden = false;
      controls.forEach(control => { control.disabled = true; });
      status.textContent = '正在開啟 PDF…';
      try {
        const task = await readingTask(api, work, error => {
          if (pass === loadPass && alive) showError(error);
        });
        if (pass !== loadPass || !alive) {
          await task.destroy();
          return;
        }
        loadingTask = task;
        const doc = await task.promise;
        if (pass !== loadPass || !alive) return;
        documentProxy = doc;
        page = Math.max(1, Math.min(doc.numPages, page));
        controls.forEach(control => { control.disabled = false; });
        render();
      } catch (error) {
        if (pass === loadPass && alive && !retry.hidden) return;
        if (pass === loadPass && alive) showError(error);
      }
    }

    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const width = viewport.clientWidth;
      if (Math.abs(width - lastWidth) < 3) return;
      lastWidth = width;
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => render());
    }) : null;
    observer?.observe(viewport);
    load();
    return {close};
  }

  window.BookPDF = Object.freeze({prepare, upload, abortUpload, cover, open, download, regenerate});
})();
