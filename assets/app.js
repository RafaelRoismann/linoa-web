/* Linoa web — app. Tudo roda no navegador: nenhuma imagem é enviada. */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const nf = (d = 0) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (n) => nf(0).format(n);
  const fmtDate = (t) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WORK = 1200;

  const KINDS = {
    colonias: { label: 'Colônias', one: 'colônia', many: 'colônias', tag: 'COLÔNIA', icon: 'i-colonias', drop: 'Arraste imagens de colônias aqui',
      sample: '../assets/img/placa.jpg', sampleName: 'Placa de Petri — colônias', sampleMeta: 'Ágar nutriente, 24 h, 37 °C' },
    celulas: { label: 'Células', one: 'célula', many: 'células', tag: 'CÉLULA', icon: 'i-celulas', drop: 'Arraste imagens de células aqui',
      sample: '../assets/img/real/nucleos.jpg', sampleName: 'Núcleos de células HeLa', sampleMeta: 'DAPI, fluorescência · foto real, CC BY 4.0' },
    sementes: { label: 'Sementes', one: 'semente', many: 'sementes', tag: 'SEMENTE', icon: 'i-sementes', drop: 'Arraste imagens de sementes aqui',
      sample: '../assets/img/sementes.jpg', sampleName: 'Lote de sementes', sampleMeta: 'Fundo claro, luz difusa' },
    ipvl: { label: 'Furos IPVL', one: 'furo', many: 'furos', tag: 'FURO', icon: 'i-ipvl', drop: 'Arraste imagens da membrana perivitelina aqui',
      sample: 'synthetic:ipvl', sampleName: 'Membrana perivitelina — furos', sampleMeta: 'Amostra sintética, sem coloração' },
  };
  const unitFor = (kind, n) => (n === 1 ? KINDS[kind].one : KINDS[kind].many);

  // ---------- estado ----------
  const state = {
    view: 'inicio',
    kind: localStorage.getItem('linoa.kind') || 'colonias',
    doc: null,      // análise aberta
    tool: 'inspect',
    undo: [], redo: [],
    labels: false,
  };
  if (!KINDS[state.kind]) state.kind = 'colonias';

  // ---------- armazenamento local (IndexedDB) ----------
  const db = (() => {
    let p;
    const open = () => p || (p = new Promise((res, rej) => {
      const r = indexedDB.open('linoa', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction('docs', mode), st = t.objectStore('docs');
        const out = fn(st);
        t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      put: (doc) => tx('readwrite', (s) => s.put(doc)),
      get: (id) => tx('readonly', (s) => s.get(id)),
      del: (id) => tx('readwrite', (s) => s.delete(id)),
    };
  })();

  const recents = {
    list() { try { return JSON.parse(localStorage.getItem('linoa.recents') || '[]'); } catch { return []; } },
    save(list) { try { localStorage.setItem('linoa.recents', JSON.stringify(list.slice(0, 24))); } catch { /* cota cheia */ } },
    upsert(meta) { const l = this.list().filter((r) => r.id !== meta.id); l.unshift(meta); this.save(l); renderRecents(); },
    remove(id) { this.save(this.list().filter((r) => r.id !== id)); renderRecents(); db.del(id).catch(() => {}); },
  };

  // ---------- detecção em Web Worker ----------
  let worker = null, wseq = 0;
  const pending = new Map();
  try {
    worker = new Worker('../assets/detector.js');
    worker.onmessage = (e) => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); e.data.ok ? p.res(e.data.result) : p.rej(new Error(e.data.error)); };
    worker.onerror = () => { worker = null; pending.forEach((p) => p.rej(new Error('worker'))); pending.clear(); };
  } catch { worker = null; }

  function detect(work, settings) {
    const { data, w, h, scale } = work;
    if (worker) {
      return new Promise((res, rej) => {
        const id = ++wseq; pending.set(id, { res, rej });
        worker.postMessage({ id, rgba: data, w, h, scale, settings });
      }).catch(() => LinoaDetector.detect(data, w, h, scale, settings));
    }
    return Promise.resolve(LinoaDetector.detect(data, w, h, scale, settings));
  }

  function settingsOf(doc) {
    return LinoaDetector.settingsFor(doc.kind, Object.assign(
      { sensitivity: doc.settings.sensitivity },
      doc.settings.polarity !== 'auto' ? { polarity: doc.settings.polarity } : {}
    ));
  }

  // ---------- imagens ----------
  async function decode(blob) {
    try {
      if ('createImageBitmap' in window) return await createImageBitmap(blob);
    } catch { /* tenta via <img> */ }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image(); img.src = url; await img.decode(); return img;
    } finally { URL.revokeObjectURL(url); }
  }
  const dims = (src) => ({ W: src.naturalWidth || src.width, H: src.naturalHeight || src.height });

  function workImage(src) {
    const { W, H } = dims(src);
    const scale = Math.max(1, Math.max(W, H) / WORK);
    const w = Math.round(W / scale), h = Math.round(H / scale);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, w, h);
    return { data: ctx.getImageData(0, 0, w, h).data, w, h, scale };
  }

  function thumbOf(src) {
    const { W, H } = dims(src), s = 320 / Math.max(W, H);
    const c = document.createElement('canvas'); c.width = Math.round(W * s); c.height = Math.round(H * s);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }

  /** Amostra sintética de membrana perivitelina com furos escuros. */
  function syntheticIPVL() {
    const S = 1100, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d');
    let seed = 42; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const bg = g.createRadialGradient(S * .45, S * .4, 50, S * .5, S * .5, S * .75);
    bg.addColorStop(0, '#efe6d6'); bg.addColorStop(1, '#d8c8ae');
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    // fibras e textura
    g.globalAlpha = .08; g.strokeStyle = '#7a6650';
    for (let i = 0; i < 90; i++) { g.lineWidth = .6 + r() * 1.2; g.beginPath(); const x = r() * S, y = r() * S; g.moveTo(x, y); g.bezierCurveTo(x + r() * 300 - 150, y + r() * 300 - 150, x + r() * 300 - 150, y + r() * 300 - 150, x + r() * 400 - 200, y + r() * 400 - 200); g.stroke(); }
    const id = g.getImageData(0, 0, S, S), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - .5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(id, 0, 0);
    g.globalAlpha = 1;
    // furos
    for (let i = 0; i < 72; i++) {
      const x = 40 + r() * (S - 80), y = 40 + r() * (S - 80), rad = 3.5 + r() * 4.5;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad * 1.4);
      gr.addColorStop(0, 'rgba(70,52,38,.95)'); gr.addColorStop(.7, 'rgba(70,52,38,.75)'); gr.addColorStop(1, 'rgba(70,52,38,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad * 1.4, 0, Math.PI * 2); g.fill();
    }
    // detritos alongados (não devem contar)
    g.strokeStyle = 'rgba(80,60,45,.55)'; g.lineCap = 'round';
    for (let i = 0; i < 6; i++) { g.lineWidth = 3; g.beginPath(); const x = r() * S, y = r() * S; g.moveTo(x, y); g.lineTo(x + 30 + r() * 40, y + r() * 30 - 15); g.stroke(); }
    return new Promise((res) => c.toBlob(res, 'image/png'));
  }

  // ---------- documentos ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  async function createDoc(blob, { name, kind, meta } = {}) {
    const src = await decode(blob);
    const { W, H } = dims(src);
    const doc = {
      id: uid(), name: name || 'Imagem', kind: kind || state.kind, meta: meta || '',
      blob, W, H, created: Date.now(), updated: Date.now(),
      settings: { polarity: 'auto', sensitivity: 1 },
      dets: [], elapsedMs: 0, polarityUsed: 'auto', thumb: thumbOf(src),
    };
    doc._work = workImage(src);
    if (src.close) src.close();
    await runDetection(doc);
    return doc;
  }

  async function runDetection(doc) {
    if (!doc._work) {
      const src = await decode(doc.blob);
      doc._work = workImage(src); if (src.close) src.close();
    }
    const r = await detect(doc._work, settingsOf(doc));
    const manual = doc.dets.filter((d) => d.status === 'manual');
    doc.dets = r.detections.map((d) => ({ ...d, id: uid() })).concat(manual);
    doc.elapsedMs = r.elapsedMs; doc.polarityUsed = r.polarityUsed;
  }

  let saveT = 0;
  function persist(doc, now) {
    clearTimeout(saveT);
    const go = () => {
      doc.updated = Date.now();
      const { _work, _url, ...plain } = doc;
      db.put(plain).catch(() => {});
      const c = counts(doc);
      recents.upsert({ id: doc.id, name: doc.name, kind: doc.kind, count: c.total, review: c.review, date: doc.created, thumb: doc.thumb });
    };
    now ? go() : (saveT = setTimeout(go, 400));
  }

  async function openFromRecent(id) {
    try {
      const doc = await db.get(id);
      if (!doc) { toast('Esta análise não está mais neste navegador.', true); recents.remove(id); return; }
      openDoc(doc);
    } catch { toast('Não foi possível abrir a análise salva.', true); }
  }

  function openDoc(doc) {
    if (state.doc && state.doc._url) URL.revokeObjectURL(state.doc._url);
    state.doc = doc; state.undo = []; state.redo = [];
    doc._url = URL.createObjectURL(doc.blob);
    go('analise');
    renderAnalysis(true);
  }

  async function openFiles(files) {
    const imgs = [...files].filter((f) => /^image\//.test(f.type) || /\.(tiff?|png|jpe?g|webp|bmp|gif|heic)$/i.test(f.name));
    if (!imgs.length) { toast('Escolha arquivos de imagem: PNG, JPG ou WebP.', true); return; }
    go('analise'); showBusy(true);
    let first = null, ok = 0, failed = [];
    for (const f of imgs) {
      try {
        const doc = await createDoc(f, { name: f.name.replace(/\.[^.]+$/, ''), kind: state.kind, meta: fmtDate(f.lastModified || Date.now()) });
        persist(doc, true); ok++;
        if (!first) { first = doc; openDoc(doc); showBusy(imgs.length > 1); }
      } catch {
        failed.push(f.name);
      }
    }
    showBusy(false);
    if (!first) { go('inicio'); }
    if (failed.length) {
      const tif = failed.some((n) => /\.tiff?$/i.test(n));
      toast(tif ? 'Este navegador não abre TIFF. Converta para PNG ou use o app Linoa para computador.' : `Não foi possível abrir ${failed.length === 1 ? failed[0] : failed.length + ' arquivos'}. Verifique o formato.`, true);
    } else if (ok > 1) toast(`${fmtInt(ok)} imagens analisadas. As outras estão em Recentes.`);
  }

  async function openSample(kind = state.kind) {
    const k = KINDS[kind];
    go('analise'); showBusy(true);
    try {
      const blob = k.sample === 'synthetic:ipvl' ? await syntheticIPVL() : await (await fetch(k.sample)).blob();
      const doc = await createDoc(blob, { name: k.sampleName, kind, meta: k.sampleMeta });
      persist(doc, true); openDoc(doc);
    } catch { toast('Não foi possível abrir a amostra. Verifique a conexão e tente de novo.', true); go('inicio'); }
    showBusy(false);
  }

  // ---------- navegação ----------
  function go(view) {
    if (view !== 'aovivo') stopCamera();
    state.view = view;
    $$('.view').forEach((v) => v.classList.toggle('on', v.dataset.view === view));
    $$('.nav-item').forEach((b) => { b.classList.toggle('on', b.dataset.view === view); b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'); });
    if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
    if (view === 'analise') { $('#anEmpty').hidden = !!state.doc; $('#an').hidden = !state.doc; fit(); }
    document.title = { inicio: 'Linoa', analise: state.doc ? `${state.doc.name} · Linoa` : 'Análise · Linoa', aovivo: 'Ao vivo · Linoa', perfil: 'Perfil · Linoa' }[view];
    if (view === 'perfil') renderProfile();
  }

  // ---------- Início ----------
  function renderKinds() {
    $('#kinds').innerHTML = Object.entries(KINDS).map(([k, v]) =>
      `<button class="kind" role="radio" aria-checked="${k === state.kind}" data-kind="${k}"><svg class="i"><use href="#${v.icon}"/></svg>${v.label}</button>`).join('');
    $('#dropTitle').textContent = KINDS[state.kind].drop;
    $('#liveKinds').innerHTML = Object.entries(KINDS).map(([k, v]) => `<button data-kind="${k}" class="${k === state.kind ? 'on' : ''}">${v.label}</button>`).join('');
  }
  function setKind(k) { state.kind = k; localStorage.setItem('linoa.kind', k); renderKinds(); const sel = $('#pfKind'); if (sel) sel.value = k; }

  function renderRecents() {
    const list = recents.list();
    $('#recentCount').textContent = list.length ? `${fmtInt(list.length)} neste navegador` : '';
    $('#recentGrid').innerHTML = list.length ? list.map((r) => `
      <div class="rcard glass" role="button" tabindex="0" data-open="${esc(r.id)}" aria-label="Abrir ${esc(r.name)}">
        <div class="rcard__img"><img src="${r.thumb}" alt=""><span class="rcard__n">${fmtInt(r.count)}<small>${esc(unitFor(r.kind, r.count))}</small></span></div>
        <div class="rcard__b"><div class="rcard__t">${esc(r.name)}</div>
        <div class="rcard__s"><span>${fmtDate(r.date)}</span>${r.review ? `<span class="dot dot--amber"></span><span>${fmtInt(r.review)} revisar</span>` : ''}</div></div>
        <button class="rcard__del" data-del="${esc(r.id)}" aria-label="Apagar ${esc(r.name)}" title="Apagar deste navegador"><svg class="i"><use href="#i-trash"/></svg></button>
      </div>`).join('') : '<div class="recent-empty">Suas análises ficam guardadas só neste navegador. Abra uma amostra para começar.</div>';
    $('#sideRecents').innerHTML = list.length ? list.slice(0, 8).map((r) => `
      <li><button data-open="${esc(r.id)}"><img src="${r.thumb}" alt=""><span style="min-width:0"><div class="t">${esc(r.name)}</div><div class="s">${fmtInt(r.count)} ${esc(unitFor(r.kind, r.count))}</div></span></button></li>`).join('')
      : '<li class="empty">Nenhuma análise ainda.</li>';
  }

  // ---------- Análise ----------
  const counts = (doc) => {
    const c = { total: doc.dets.length, detected: 0, review: 0, manual: 0 };
    doc.dets.forEach((d) => { c[d.status === 'detected' ? 'detected' : d.status]++; });
    return c;
  };
  const diam = (d) => 2 * Math.sqrt(d.area / Math.PI);

  function bracket(d) {
    const a = Math.min(Math.min(d.w, d.h) * 0.3, 40), x = d.x, y = d.y, X = d.x + d.w, Y = d.y + d.h;
    return `M${x} ${y + a}V${y}H${x + a}M${X - a} ${y}H${X}V${y + a}M${X} ${Y - a}V${Y}H${X - a}M${x + a} ${Y}H${x}V${Y - a}`;
  }

  function renderOverlay() {
    const doc = state.doc; if (!doc) return;
    const svg = $('#overlay');
    svg.setAttribute('viewBox', `0 0 ${doc.W} ${doc.H}`);
    const fs = Math.max(10, Math.min(doc.W, doc.H) / 70);
    svg.innerHTML = doc.dets.map((d, i) => {
      const cls = d.status === 'review' ? 'rev' : d.status === 'manual' ? 'man' : 'det';
      const pad = Math.max(4, d.w * 0.15);
      return `<g class="${cls}" data-id="${d.id}"><rect class="hit" x="${d.x - pad}" y="${d.y - pad}" width="${d.w + 2 * pad}" height="${d.h + 2 * pad}"/><path d="${bracket(d)}"/>${state.labels ? `<text x="${d.x + d.w / 2}" y="${d.y - fs * .35}" font-size="${fs}" text-anchor="middle">${i + 1}</text>` : ''}</g>`;
    }).join('');
  }

  function renderPanel() {
    const doc = state.doc; if (!doc) return;
    const c = counts(doc);
    rollCount($('#rCount'), c.total);
    $('#rUnit').textContent = `${unitFor(doc.kind, c.total)} na imagem`;
    $('#rDet').textContent = `${fmtInt(c.detected)} detectad${c.detected === 1 ? 'a' : 'as'}`;
    $('#rRev').textContent = `${fmtInt(c.review)} revisar`;
    $('#rRevBtn').hidden = !c.review;
    $('#rManWrap').hidden = !c.manual;
    $('#rMan').textContent = `${fmtInt(c.manual)} manua${c.manual === 1 ? 'l' : 'is'}`;
    const auto = doc.dets.filter((d) => d.status !== 'manual');
    $('#sConf').textContent = auto.length ? nf(2).format(auto.reduce((a, d) => a + d.confidence, 0) / auto.length) : '—';
    $('#sTime').textContent = `${fmtInt(Math.round(doc.elapsedMs))} ms`;
    const ds = doc.dets.map(diam);
    $('#sDiam').textContent = ds.length ? `${nf(1).format(ds.reduce((a, b) => a + b, 0) / ds.length)} px` : '—';
    $('#sPol').textContent = doc.polarityUsed === 'dark' ? 'escuro em claro' : doc.polarityUsed === 'bright' ? 'claro em escuro' : '—';
    // histograma
    const bins = 16, hist = new Array(bins).fill(0);
    if (ds.length) {
      const lo = Math.min(...ds), hi = Math.max(...ds), span = Math.max(1e-6, hi - lo);
      ds.forEach((v) => hist[Math.min(bins - 1, Math.floor((v - lo) / span * bins))]++);
      const m = Math.max(...hist);
      if ($$('#hist i').length !== bins) $('#hist').innerHTML = hist.map((_, i) => `<i style="height:2%;--i:${i}"></i>`).join('');
      const bars = $$('#hist i');
      requestAnimationFrame(() => hist.forEach((n, i) => { bars[i].style.height = (n ? Math.max(4, n / m * 100) : 2) + '%'; bars[i].title = `${fmtInt(n)} entre ${fmtInt(Math.round(lo + i * span / bins))} e ${fmtInt(Math.round(lo + (i + 1) * span / bins))} px`; }));
      $('#hMin').textContent = fmtInt(Math.round(lo)); $('#hMid').textContent = fmtInt(Math.round((lo + hi) / 2)); $('#hMax').textContent = fmtInt(Math.round(hi));
    } else { $('#hist').innerHTML = ''; $('#hMin').textContent = $('#hMid').textContent = $('#hMax').textContent = ''; }
    $('#undo').disabled = !state.undo.length; $('#redo').disabled = !state.redo.length;
    $('#exportCsv').disabled = !c.total;
  }

  function renderAnalysis(fresh) {
    const doc = state.doc; if (!doc) return;
    $('#anEmpty').hidden = true; $('#an').hidden = false;
    if (fresh) {
      const img = $('#anImg'); img.src = doc._url; img.alt = doc.name;
      $('#anName').value = doc.name;
      $('#anMeta').textContent = doc.meta || '';
      $('#kindSel').value = doc.kind;
      $$('#pol button').forEach((b) => b.classList.toggle('on', b.dataset.pol === doc.settings.polarity));
      $('#sens').value = doc.settings.sensitivity; $('#sensV').textContent = nf(1).format(doc.settings.sensitivity);
      fit();
    }
    renderOverlay(); renderPanel();
    document.title = `${doc.name} · Linoa`;
  }

  function fit() {
    const doc = state.doc; if (!doc) return;
    const st = $('#stage'), fr = $('#frame');
    const mobile = window.matchMedia('(max-width: 860px)').matches;
    const bw = st.clientWidth - (mobile ? 0 : 24), bh = st.clientHeight - 24;
    if (bw <= 0) return;
    const s = mobile ? Math.min(bw / doc.W, (window.innerHeight * 0.62) / doc.H) : Math.min(bw / doc.W, (bh > 80 ? bh : bw) / doc.H);
    fr.style.width = Math.round(doc.W * s) + 'px'; fr.style.height = Math.round(doc.H * s) + 'px';
  }

  // Etapas visíveis enquanto o detector roda; a última acende quando o resultado chega.
  let stepT = 0;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function showBusy(on) {
    const b = $('#busy'), li = $$('#runSteps li');
    clearInterval(stepT);
    if (on) {
      b.hidden = false; let k = 0;
      const mark = () => li.forEach((el, j) => { el.classList.toggle('on', j <= k); el.classList.toggle('cur', j === k); });
      mark(); stepT = setInterval(() => { if (k < li.length - 2) { k++; mark(); } }, 180);
    } else {
      if (b.hidden) return;
      li.forEach((el) => { el.classList.add('on'); el.classList.remove('cur'); });
      setTimeout(() => { b.hidden = true; }, 160);
    }
  }
  let lastCount = null;
  function rollCount(el, to) {
    const from = lastCount == null || reduceMotion ? to : lastCount; lastCount = to;
    if (from === to) { el.textContent = fmtInt(to); return; }
    const t0 = performance.now(), dur = 700;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmtInt(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    setTimeout(() => { el.textContent = fmtInt(to); }, dur + 200);
  }

  function snapshot() { state.undo.push(JSON.stringify(state.doc.dets)); if (state.undo.length > 100) state.undo.shift(); state.redo = []; }
  function changed() { renderOverlay(); renderPanel(); persist(state.doc); }

  function toImageCoords(ev) {
    const r = $('#frame').getBoundingClientRect(), doc = state.doc;
    return { x: (ev.clientX - r.left) / r.width * doc.W, y: (ev.clientY - r.top) / r.height * doc.H };
  }

  function setTool(t) {
    state.tool = t; $('#frame').dataset.tool = t;
    $$('#tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  }

  async function redetect() {
    const doc = state.doc; if (!doc) return;
    snapshot(); showBusy(true);
    try { await runDetection(doc); } catch { toast('A análise falhou. Tente outra sensibilidade.', true); }
    showBusy(false); changed();
  }

  // ---------- exportação ----------
  const slug = (s) => (s || 'linoa').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'linoa';
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function exportCsv() {
    const doc = state.doc; if (!doc) return;
    const f = (v, d = 1) => Number(v).toFixed(d);
    const rows = ['id,x_px,y_px,largura_px,altura_px,area_px2,diametro_px,confianca,status'];
    doc.dets.forEach((d, i) => rows.push([i + 1, f(d.x + d.w / 2), f(d.y + d.h / 2), f(d.w), f(d.h), f(d.area, 0), f(diam(d), 2), d.status === 'manual' ? '' : f(d.confidence, 2), d.status].join(',')));
    download(new Blob([rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }), `${slug(doc.name)}.csv`);
    toast(`CSV exportado com ${fmtInt(doc.dets.length)} linhas.`);
  }
  async function exportPng() {
    const doc = state.doc; if (!doc) return;
    const src = await decode(doc.blob);
    const c = document.createElement('canvas'); c.width = doc.W; c.height = doc.H;
    const g = c.getContext('2d'); g.drawImage(src, 0, 0);
    g.lineWidth = Math.max(2, Math.min(doc.W, doc.H) / 450); g.lineCap = 'round'; g.lineJoin = 'round';
    doc.dets.forEach((d) => { g.strokeStyle = d.status === 'review' ? '#F2C94C' : d.status === 'manual' ? '#9CC8E4' : '#6FE0B5'; g.stroke(new Path2D(bracket(d))); });
    c.toBlob((b) => { download(b, `${slug(doc.name)}-anotada.png`); toast('Imagem anotada exportada.'); }, 'image/png');
  }

  // ---------- Ao vivo ----------
  const live = { stream: null, timer: 0, busy: false, devices: [] };
  async function startCamera(deviceId) {
    const msg = $('#liveMsg');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = 'Este navegador não dá acesso à câmera. Use Chrome, Edge ou Safari atualizados.'; return; }
    try {
      stopCamera();
      live.stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = $('#video'); v.srcObject = live.stream; await v.play();
      $('.live__stage').classList.add('on'); $('#liveHud').hidden = false;
      $('#camStop').disabled = false; $('#capture').disabled = false;
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const cur = live.stream.getVideoTracks()[0].getSettings().deviceId;
      $('#camSel').innerHTML = devs.length > 1 ? devs.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cur ? 'selected' : ''}>${esc(d.label || 'Câmera ' + (i + 1))}</option>`).join('') : '';
      tick();
    } catch (e) {
      msg.textContent = e && e.name === 'NotAllowedError' ? 'A câmera foi bloqueada. Permita o acesso nas configurações do navegador e tente de novo.' : 'Nenhuma câmera encontrada. Conecte a câmera do microscópio e tente de novo.';
    }
  }
  function stopCamera() {
    clearTimeout(live.timer);
    if (live.stream) live.stream.getTracks().forEach((t) => t.stop());
    live.stream = null;
    const st = $('.live__stage'); if (st) st.classList.remove('on');
    if ($('#liveHud')) { $('#liveHud').hidden = true; $('#camStop').disabled = true; $('#capture').disabled = true; $('#liveSvg').innerHTML = ''; }
  }
  async function tick() {
    if (!live.stream) return;
    const v = $('#video');
    if (v.videoWidth && !live.busy) {
      live.busy = true;
      const s = Math.max(1, Math.max(v.videoWidth, v.videoHeight) / 720), w = Math.round(v.videoWidth / s), h = Math.round(v.videoHeight / s);
      const c = tick.c || (tick.c = document.createElement('canvas')); c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, w, h);
      try {
        const r = await detect({ data: g.getImageData(0, 0, w, h).data, w, h, scale: s }, LinoaDetector.settingsFor(state.kind));
        if (live.stream) {
          const svg = $('#liveSvg'), vw = v.videoWidth, vh = v.videoHeight;
          svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`); svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
          svg.innerHTML = r.detections.map((d) => `<g class="${d.status === 'review' ? 'rev' : 'det'}"><path d="${bracket(d)}"/></g>`).join('');
          $('#liveCount').textContent = fmtInt(r.detections.length);
          $('#liveUnit').textContent = `${unitFor(state.kind, r.detections.length)} no quadro`;
        }
      } catch { /* quadro perdido */ }
      live.busy = false;
    }
    live.timer = setTimeout(tick, 450);
  }
  async function capture() {
    const v = $('#video'); if (!v.videoWidth) return;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    stopCamera(); go('analise'); showBusy(true);
    try {
      const doc = await createDoc(blob, { name: `Captura ao vivo — ${KINDS[state.kind].many}`, kind: state.kind, meta: fmtDate(Date.now()) });
      persist(doc, true); openDoc(doc);
    } catch { toast('Não foi possível analisar o quadro capturado.', true); }
    showBusy(false);
  }

  // ---------- aviso ----------
  let toastT = 0;
  function toast(text, err) {
    const t = $('#toast'); t.textContent = text; t.classList.toggle('err', !!err); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 6000 : 3200);
  }

  // ---------- eventos ----------
  function bind() {
    $$('.nav-item').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
    document.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); recents.remove(del.dataset.del); if (state.doc && state.doc.id === del.dataset.del) { state.doc = null; } toast('Análise apagada deste navegador.'); return; }
      const op = e.target.closest('[data-open]'); if (op) { openFromRecent(op.dataset.open); return; }
      const k = e.target.closest('[data-kind]'); if (k) { setKind(k.dataset.kind); return; }
      const g = e.target.closest('[data-go]'); if (g) { go(g.dataset.go); return; }
      if (e.target.closest('[data-sample]')) openSample();
    });
    $('#recentGrid').addEventListener('keydown', (e) => { const c = e.target.closest('[data-open]'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openFromRecent(c.dataset.open); } });

    const drop = $('#drop'), file = $('#file');
    $('#pick').addEventListener('click', (e) => { e.stopPropagation(); file.click(); });
    $('#sample').addEventListener('click', (e) => { e.stopPropagation(); openSample(); });
    drop.addEventListener('click', () => file.click());
    drop.addEventListener('keydown', (e) => { if (e.target === drop && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); file.click(); } });
    file.addEventListener('change', () => { if (file.files.length) openFiles(file.files); file.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => document.addEventListener(t, (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); drop.classList.add('over'); } }));
    ['dragleave', 'drop'].forEach((t) => document.addEventListener(t, (e) => { if (t === 'dragleave' && e.relatedTarget) return; drop.classList.remove('over'); }));
    document.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); openFiles(e.dataTransfer.files); } });
    window.addEventListener('paste', (e) => { const f = [...(e.clipboardData || {}).files || []]; if (f.length) openFiles(f); });

    // Análise
    $('#kindSel').innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    $('#kindSel').addEventListener('change', (e) => { state.doc.kind = e.target.value; setKind(e.target.value); redetect(); });
    $$('#pol button').forEach((b) => b.addEventListener('click', () => {
      state.doc.settings.polarity = b.dataset.pol; $$('#pol button').forEach((x) => x.classList.toggle('on', x === b)); redetect();
    }));
    let sensT = 0;
    $('#sens').addEventListener('input', (e) => {
      const v = +e.target.value; $('#sensV').textContent = nf(1).format(v); state.doc.settings.sensitivity = v;
      clearTimeout(sensT); sensT = setTimeout(redetect, 220);
    });
    $('#anName').addEventListener('input', (e) => { state.doc.name = e.target.value.trim() || 'Sem nome'; persist(state.doc); });
    $('#anName').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
    $$('#tools button').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
    $('#labels').addEventListener('change', (e) => { state.labels = e.target.checked; renderOverlay(); });
    $('#undo').addEventListener('click', undo); $('#redo').addEventListener('click', redo);
    $('#exportCsv').addEventListener('click', exportCsv); $('#exportPng').addEventListener('click', exportPng);
    let revIdx = 0;
    $('#rRevBtn').addEventListener('click', () => {
      const revs = state.doc.dets.filter((d) => d.status === 'review'); if (!revs.length) return;
      const d = revs[revIdx++ % revs.length];
      $$('#overlay g.hl').forEach((g) => g.classList.remove('hl'));
      const g = $(`#overlay g[data-id="${d.id}"]`); if (g) { g.classList.add('hl'); showTip(d); setTimeout(() => g.classList.remove('hl'), 1600); }
    });

    const frame = $('#frame'), tip = $('#tip');
    function showTip(d) {
      const r = frame.getBoundingClientRect();
      tip.style.left = ((d.x + d.w / 2) / state.doc.W * r.width) + 'px';
      tip.style.top = (d.y / state.doc.H * r.height) + 'px';
      tip.textContent = d.status === 'manual' ? `${KINDS[state.doc.kind].tag} · MANUAL` : `${KINDS[state.doc.kind].tag} · ${nf(2).format(d.confidence)}${d.status === 'review' ? ' · REVISAR' : ''}`;
      tip.hidden = false;
    }
    frame.addEventListener('pointermove', (e) => {
      const g = e.target.closest('g[data-id]');
      if (!g || !state.doc) { tip.hidden = true; return; }
      const d = state.doc.dets.find((x) => x.id === g.dataset.id); if (d) showTip(d);
    });
    frame.addEventListener('pointerleave', () => { tip.hidden = true; });
    frame.addEventListener('click', (e) => {
      const doc = state.doc; if (!doc) return;
      const g = e.target.closest('g[data-id]');
      const d = g && doc.dets.find((x) => x.id === g.dataset.id);
      if (state.tool === 'add') {
        const p = toImageCoords(e);
        const ds = doc.dets.map(diam).sort((a, b) => a - b);
        const size = ds.length ? ds[ds.length >> 1] : Math.min(doc.W, doc.H) / 40;
        snapshot();
        doc.dets.push({ id: uid(), x: p.x - size / 2, y: p.y - size / 2, w: size, h: size, area: Math.PI * size * size / 4, confidence: 1, status: 'manual' });
        changed();
      } else if (d && state.tool === 'remove') {
        snapshot(); doc.dets = doc.dets.filter((x) => x !== d); tip.hidden = true; changed();
      } else if (d && state.tool === 'inspect' && d.status === 'review') {
        snapshot(); d.status = 'detected'; changed(); showTip(d);
      }
    });
    frame.addEventListener('contextmenu', (e) => {
      const g = e.target.closest('g[data-id]'); if (!g) return;
      e.preventDefault(); const doc = state.doc; const d = doc.dets.find((x) => x.id === g.dataset.id);
      if (d) { snapshot(); doc.dets = doc.dets.filter((x) => x !== d); tip.hidden = true; changed(); }
    });

    new ResizeObserver(fit).observe($('#stage'));

    document.addEventListener('keydown', (e) => {
      if (state.view !== 'analise' || !state.doc || e.target.closest('input, select, textarea')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod) return;
      const t = { v: 'inspect', a: 'add', r: 'remove' }[e.key.toLowerCase()]; if (t) setTool(t);
      if (e.key.toLowerCase() === 'l') { $('#labels').click(); }
    });

    // Ao vivo
    $('#camStart').addEventListener('click', () => startCamera());
    $('#camStop').addEventListener('click', stopCamera);
    $('#capture').addEventListener('click', capture);
    $('#camSel').addEventListener('change', (e) => startCamera(e.target.value));
    $('#liveKinds').addEventListener('click', (e) => { const b = e.target.closest('[data-kind]'); if (b) setKind(b.dataset.kind); });

    window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (['inicio', 'analise', 'aovivo', 'perfil'].includes(v) && v !== state.view) go(v); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
  }

  function undo() { if (!state.undo.length) return; state.redo.push(JSON.stringify(state.doc.dets)); state.doc.dets = JSON.parse(state.undo.pop()); changed(); }
  function redo() { if (!state.redo.length) return; state.undo.push(JSON.stringify(state.doc.dets)); state.doc.dets = JSON.parse(state.redo.pop()); changed(); }


  // ---------- conta e perfil ----------
  const Auth = window.LinoaAuth;
  let profile = null;
  async function loadProfile() {
    profile = null;
    if (Auth && Auth.enabled && Auth.session()) {
      try { profile = await Auth.profile(); }
      catch (e) { const ss = Auth.session(); profile = ss ? { email: ss.user.email, nome: '', papel: '', offline: true } : null; }
      if (profile && profile.ativo === false) { await Auth.signOut(); profile = null; toast(Auth.messages.inactive, true); }
      if (profile && profile.tipo_padrao && KINDS[profile.tipo_padrao] && !localStorage.getItem('linoa.kindSet')) setKind(profile.tipo_padrao);
    }
    renderAccount();
  }
  function renderAccount() {
    const on = !!profile;
    const name = on ? (profile.nome || profile.email) : 'Modo local';
    $('#sideName').textContent = name;
    $('#sideSub').textContent = on ? (profile.offline ? 'Servidor do laboratório offline' : profile.laboratorio || Auth.papelLabel(profile.papel)) : 'Entrar na sua conta';
    $('#sideAvatar').innerHTML = on ? esc(Auth.initials(profile)) : '<svg class="i"><use href="#i-user"/></svg>';
    renderProfile();
  }
  function renderProfile() {
    const on = !!profile;
    $('#pfAvatar').innerHTML = on ? esc(Auth.initials(profile)) : '<svg class="i"><use href="#i-user"/></svg>';
    $('#pfName').textContent = on ? (profile.nome || profile.email) : 'Modo local';
    $('#pfEmail').textContent = on ? profile.email : (Auth && Auth.enabled ? 'Sem conta conectada' : 'Contas do laboratório em ativação');
    $('#pfSignIn').hidden = on; $('#pfSignOut').hidden = !on;
    $('#pfAccount').hidden = !on; $('#pfSecurity').hidden = !on; $('#pfLocal').hidden = !(on && profile.offline);
    if (on) { $('#pfLab').textContent = profile.offline ? 'Servidor offline' : profile.laboratorio || '—'; $('#pfRole').textContent = profile.offline ? '—' : Auth.papelLabel(profile.papel); }
    $('#pfKind').value = state.kind;
    const n = recents.list().length;
    $('#pfData').textContent = n ? `${fmtInt(n)} ${n === 1 ? 'análise guardada' : 'análises guardadas'} neste navegador, com imagens e ajustes.` : 'Nenhuma análise guardada neste navegador.';
    $('#pfClear').disabled = !n;
  }
  function bindProfile() {
    $('#pfKind').innerHTML = Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    $('#pfKind').addEventListener('change', async (e) => {
      setKind(e.target.value); localStorage.setItem('linoa.kindSet', '1');
      if (profile) { try { await Auth.savePreferences({ tipo_padrao: e.target.value }); } catch { /* fica local */ } }
      toast('Preferência salva.');
    });
    $('#pfSignOut').addEventListener('click', async () => { await Auth.signOut(); location.replace('../entrar/'); });
    $('#pfPassForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = $('#pfPass').value, m = $('#pfPassMsg'); m.hidden = false;
      if (v.length < 10) { m.textContent = 'Use pelo menos 10 caracteres.'; m.style.color = 'var(--error)'; return; }
      try { await Auth.changePassword($('#pfPassOld').value, v); $('#pfPass').value = ''; $('#pfPassOld').value = ''; m.textContent = 'Senha trocada.'; m.style.color = 'var(--lumen-ink)'; }
      catch (err) { m.textContent = err.message; m.style.color = 'var(--error)'; }
    });
    $('#pfClear').addEventListener('click', () => { $('#pfClearN').textContent = fmtInt(recents.list().length); $('#pfConfirm').hidden = false; });
    $('#pfClearNo').addEventListener('click', () => { $('#pfConfirm').hidden = true; });
    $('#pfClearYes').addEventListener('click', async () => {
      const ids = recents.list().map((r) => r.id);
      for (const id of ids) await db.del(id).catch(() => {});
      recents.save([]); renderRecents(); state.doc = null; $('#pfConfirm').hidden = true; renderProfile();
      toast('Análises apagadas deste navegador.');
    });
    if (Auth) Auth.onChange((sess) => { if (!sess) { location.replace('../entrar/?next=' + encodeURIComponent('/app/' + location.hash)); return; } loadProfile(); });
  }

  // ---------- início ----------
  bind(); bindProfile(); loadProfile(); renderKinds(); renderRecents(); setTool('inspect');
  const params = new URLSearchParams(location.search);
  const amostra = params.get('amostra');
  const sampleKind = { placa: 'colonias', colonias: 'colonias', celulas: 'celulas', sementes: 'sementes', ipvl: 'ipvl' }[amostra];
  if (sampleKind) { history.replaceState(null, '', location.pathname + '#analise'); setKind(sampleKind); openSample(sampleKind); }
  else {
    const v = location.hash.slice(1);
    go(['inicio', 'aovivo', 'perfil'].includes(v) ? v : 'inicio');
    if (v === 'analise') {
      const last = recents.list()[0];
      if (last) openFromRecent(last.id); else go('analise');
    }
  }
})();
