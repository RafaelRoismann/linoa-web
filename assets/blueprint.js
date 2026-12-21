/*
 * Linoa — linguagem "planta técnica": molduras com nós, faixas generativas animadas,
 * pipeline de detecção explicado com as etapas reais e gráfico que se desenha.
 * Tudo em canvas/SVG, sem bibliotecas. Respeita prefers-reduced-motion e pausa fora da tela.
 */
(function () {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const C = { ink: '#1C2420', graphite: '#5F6964', lumen: '#2E8F6F', lumenInk: '#24715A', glow: '#6FE0B5', amber: '#F2C94C', sky: '#D6E5EE', mist: '#DFE6E2', paper: '#F5F6F4', grid: 'rgba(28,36,32,.07)' };
  const fmt = new Intl.NumberFormat('pt-BR');

  // ---------- molduras com nós ----------
  function frames(root = document) {
    root.querySelectorAll('.bp-frame').forEach((el) => {
      if (el.querySelector(':scope > .node')) return;
      for (let i = 0; i < 4; i++) { const n = document.createElement('i'); n.className = 'node'; n.setAttribute('aria-hidden', 'true'); el.appendChild(n); }
    });
  }

  // ---------- utilidades de canvas ----------
  function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function fitCanvas(cv) {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return { w, h, d };
  }
  /** Anima `draw(t, dt)` só enquanto o elemento estiver visível. */
  function loop(el, draw) {
    let raf = 0, on = false, last = 0, t = 0;
    const tick = (now) => { const dt = Math.min(64, now - (last || now)); last = now; t += dt; draw(t, dt); if (on) raf = requestAnimationFrame(tick); };
    if (reduce) { draw(2400, 0); addEventListener('resize', () => draw(2400, 0)); return; }
    new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting && !on) { on = true; last = 0; raf = requestAnimationFrame(tick); }
      else if (!e.isIntersecting && on) { on = false; cancelAnimationFrame(raf); }
    })).observe(el);
    draw(0, 0);
  }
  function gridLines(ctx, w, h, step, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 0.5; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 0.5; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
  }

  // ---------- faixa 1: objetos detectados por uma varredura ----------
  function stripScan(el) {
    const cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
    const label = el.querySelector('[data-count]');
    let items = [], W = 0;
    const seed = () => {
      const { w, h, d } = fitCanvas(cv); W = w;
      const r = rng(11), n = Math.round(w / d / 4.2);
      items = Array.from({ length: n }, () => ({ x: r() * w, y: (0.12 + r() * 0.8) * h, s: (3 + r() * 5) * d, v: (0.004 + r() * 0.01) * d, ph: r() * 6.28, hit: 0, rev: r() < 0.08 }));
    };
    seed(); addEventListener('resize', seed);
    loop(el, (t) => {
      const { w, h, d } = fitCanvas(cv); if (w !== W) seed();
      ctx.clearRect(0, 0, w, h); gridLines(ctx, w, h, 24 * d, C.grid);
      const period = 7000, sx = ((t % period) / period) * (w + 160 * d) - 80 * d;
      // feixe
      const g = ctx.createLinearGradient(sx - 90 * d, 0, sx, 0);
      g.addColorStop(0, 'rgba(111,224,181,0)'); g.addColorStop(1, 'rgba(111,224,181,.28)');
      ctx.fillStyle = g; ctx.fillRect(sx - 90 * d, 0, 90 * d, h);
      ctx.fillStyle = C.lumen; ctx.fillRect(sx, 0, 1.5 * d, h);
      let count = 0;
      for (const it of items) {
        const x = (it.x + t * it.v) % w, y = it.y + Math.sin(t / 900 + it.ph) * 3 * d;
        const passed = x < sx;
        if (passed && !reduce) it.hit = Math.min(1, it.hit + 0.08); else if (x > sx + 4 * d) it.hit = 0;
        if (reduce) it.hit = 1;
        const s = it.s;
        if (it.hit > 0) {
          count++;
          const col = it.rev ? C.amber : C.lumen;
          ctx.fillStyle = it.rev ? 'rgba(242,201,76,.35)' : 'rgba(46,143,111,.22)';
          ctx.fillRect(x - s / 2, y - s / 2, s, s);
          ctx.strokeStyle = col; ctx.lineWidth = 1.2 * d;
          const a = s * 0.9, p = s / 2 + 3 * d * it.hit;
          ctx.beginPath();
          ctx.moveTo(x - p, y - p + a * .4); ctx.lineTo(x - p, y - p); ctx.lineTo(x - p + a * .4, y - p);
          ctx.moveTo(x + p - a * .4, y - p); ctx.lineTo(x + p, y - p); ctx.lineTo(x + p, y - p + a * .4);
          ctx.moveTo(x + p, y + p - a * .4); ctx.lineTo(x + p, y + p); ctx.lineTo(x + p - a * .4, y + p);
          ctx.moveTo(x - p + a * .4, y + p); ctx.lineTo(x - p, y + p); ctx.lineTo(x - p, y + p - a * .4);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(36,113,90,.55)'; ctx.lineWidth = 1 * d;
          ctx.strokeRect(x - s / 2 + .5, y - s / 2 + .5, s, s);
        }
      }
      if (label) label.textContent = 'detectados ' + String(count).padStart(3, '0');
    });
  }

  // ---------- faixa 2: linhas pontilhadas em redemoinho (placa vista de cima) ----------
  function stripFlow(el) {
    const cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
    loop(el, (t) => {
      const { w, h, d } = fitCanvas(cv);
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, lines = 46, rot = t / 9000;
      ctx.fillStyle = C.lumenInk;
      for (let i = 0; i < lines; i++) {
        const a0 = (i / lines) * Math.PI * 2 + rot;
        for (let k = 0; k < 70; k++) {
          const f = k / 70, r = (0.04 + f) * Math.max(w, h) * 0.55;
          const a = a0 + f * 2.2 + Math.sin(t / 2400 + i) * 0.05;
          const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.42;
          if (x < 0 || x > w || y < 0 || y > h) continue;
          ctx.globalAlpha = 0.18 + 0.55 * (1 - f);
          const s = (0.7 + (1 - f) * 1.1) * d;
          ctx.fillRect(x, y, s, s);
        }
      }
      ctx.globalAlpha = 1;
      const pulse = 1 + Math.sin(t / 700) * 0.15;
      const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, 26 * d * pulse);
      rg.addColorStop(0, 'rgba(111,224,181,.9)'); rg.addColorStop(1, 'rgba(111,224,181,0)');
      ctx.fillStyle = rg; ctx.fillRect(cx - 30 * d, cy - 30 * d, 60 * d, 60 * d);
      ctx.fillStyle = C.lumen; ctx.fillRect(cx - 3.5 * d, cy - 3.5 * d, 7 * d, 7 * d);
    });
  }

  // ---------- faixa 3: ondas (sinal do microscópio ao vivo) ----------
  function stripWave(el) {
    const cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
    loop(el, (t) => {
      const { w, h, d } = fitCanvas(cv);
      ctx.clearRect(0, 0, w, h); gridLines(ctx, w, h, 24 * d, C.grid);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath(); ctx.lineWidth = (k ? 1 : 1.6) * d; ctx.strokeStyle = k ? 'rgba(36,113,90,.35)' : C.lumen;
        for (let x = 0; x <= w; x += 3 * d) {
          const y = h / 2 + Math.sin(x / (38 * d) + t / 700 + k * 1.3) * h * (0.26 - k * 0.07) * Math.sin(x / w * Math.PI);
          x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    });
  }

  // ---------- pipeline explicado com as etapas reais do detector ----------
  function pipeline(el) {
    const img = new Image(); img.decoding = 'async'; img.src = el.dataset.src;
    const cvs = el.querySelectorAll('canvas'), stats = el.querySelectorAll('[data-stat]');
    const nodes = el.querySelectorAll('.pipe__node'), bar = el.querySelector('.pipe__fill');
    img.onload = () => {
      const S = 240, f = parseFloat(el.dataset.crop || '0.46'), sw = Math.min(img.naturalWidth, img.naturalHeight) * f;
      const sx = (img.naturalWidth - sw) * (f < 0.9 ? 0.33 : 0.5), sy = (img.naturalHeight - sw) * (f < 0.9 ? 0.37 : 0.5);
      const c = document.createElement('canvas'); c.width = S; c.height = S;
      const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, sx, sy, sw, sw, 0, 0, S, S);
      const rgba = cx.getImageData(0, 0, S, S).data;
      const set = Object.assign({}, LinoaDetector.settingsFor(el.dataset.kind || 'colonias'), el.dataset.polarity ? { polarity: el.dataset.polarity } : {});
      const ex = LinoaDetector.explain(rgba, S, S, set);
      const r = LinoaDetector.detect(rgba, S, S, 1, set);
      const paint = (i, fn) => { const k = cvs[i]; if (!k) return; k.width = S; k.height = S; const g = k.getContext('2d'); const id = g.createImageData(S, S); fn(id.data); g.putImageData(id, 0, 0); return g; };
      // 1. original
      cvs[0].width = S; cvs[0].height = S; cvs[0].getContext('2d').drawImage(c, 0, 0);
      // 2. cinza
      paint(1, (o) => { for (let i = 0; i < S * S; i++) { const v = ex.gray[i] * 255; o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v; o[i * 4 + 3] = 255; } });
      // 3. realce (top-hat), em mapa sálvia
      paint(2, (o) => { for (let i = 0; i < S * S; i++) { const v = Math.min(1, ex.top[i] / (ex.maxTop || 1) * 1.4); o[i * 4] = 28 + v * (111 - 28); o[i * 4 + 1] = 36 + v * (224 - 36); o[i * 4 + 2] = 32 + v * (181 - 32); o[i * 4 + 3] = 255; } });
      // 4. máscara após o limiar
      paint(3, (o) => { for (let i = 0; i < S * S; i++) { const m = ex.mask[i]; o[i * 4] = m ? 28 : 245; o[i * 4 + 1] = m ? 36 : 246; o[i * 4 + 2] = m ? 32 : 244; o[i * 4 + 3] = 255; } });
      // 5. resultado
      const g5 = cvs[4].getContext('2d'); cvs[4].width = S; cvs[4].height = S; g5.drawImage(c, 0, 0);
      g5.lineWidth = 1.6; g5.lineCap = 'round';
      for (const dd of r.detections) {
        g5.strokeStyle = dd.status === 'review' ? C.amber : C.glow;
        const a = Math.min(dd.w, dd.h) * 0.3, x = dd.x, y = dd.y, X = x + dd.w, Y = y + dd.h;
        g5.beginPath();
        g5.moveTo(x, y + a); g5.lineTo(x, y); g5.lineTo(x + a, y); g5.moveTo(X - a, y); g5.lineTo(X, y); g5.lineTo(X, y + a);
        g5.moveTo(X, Y - a); g5.lineTo(X, Y); g5.lineTo(X - a, Y); g5.moveTo(x + a, Y); g5.lineTo(x, Y); g5.lineTo(x, Y - a);
        g5.stroke();
      }
      const vals = {
        px: fmt.format(S * S) + ' px',
        bg: 'fundo r = ' + ex.radius + ' px',
        thr: 'limiar ' + ex.threshold.toFixed(3).replace('.', ','),
        comp: fmt.format(ex.components) + ' regiões',
        count: fmt.format(r.detections.length) + ' objetos',
      };
      stats.forEach((s) => { s.textContent = vals[s.dataset.stat] || ''; });
      // avanço das etapas
      let i = 0;
      const go = () => {
        nodes.forEach((n, j) => { n.classList.toggle('on', j <= i); n.classList.toggle('cur', j === i); });
        el.dataset.k = i;
        if (bar) bar.style.width = (i / (nodes.length - 1) * 80) + '%';
      };
      nodes.forEach((n, j) => n.addEventListener('click', () => { i = j; go(); }));
      if (reduce) { i = nodes.length - 1; go(); return; }
      let timer = 0;
      new IntersectionObserver((es) => es.forEach((e) => {
        clearInterval(timer);
        if (e.isIntersecting) { go(); timer = setInterval(() => { i = (i + 1) % nodes.length; go(); }, 1900); }
      }), { threshold: 0.35 }).observe(el);
      go();
    };
  }

  // ---------- gráfico que se desenha (curva de crescimento) ----------
  function growth(el) {
    const svg = el.querySelector('svg'); if (!svg) return;
    const W = 560, H = 260, P = { l: 44, r: 18, t: 18, b: 34 };
    const pts = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24].map((h) => ({ h, v: 0.05 + 1.85 / (1 + Math.exp(-(h - 9) / 1.9)) }));
    const X = (h) => P.l + h / 24 * (W - P.l - P.r), Y = (v) => H - P.b - v / 2 * (H - P.t - P.b);
    let s = '';
    for (let v = 0; v <= 2; v += 0.5) s += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" class="g-grid"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="g-tick">${v.toFixed(1).replace('.', ',')}</text>`;
    for (let h = 0; h <= 24; h += 6) s += `<line x1="${X(h)}" x2="${X(h)}" y1="${P.t}" y2="${H - P.b}" class="g-grid"/><text x="${X(h)}" y="${H - P.b + 18}" text-anchor="middle" class="g-tick">${h} h</text>`;
    const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p.h).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join('');
    s += `<path d="${d}" class="g-line" pathLength="1"/>`;
    s += pts.map((p, i) => `<circle cx="${X(p.h)}" cy="${Y(p.v)}" r="3.2" class="g-pt" style="--i:${i}"/>`).join('');
    const last = pts[pts.length - 1];
    s += `<text x="${X(last.h) - 6}" y="${Y(last.v) - 12}" text-anchor="end" class="g-val">DO 1,90</text>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s;
    if (reduce) { el.classList.add('drawn'); return; }
    new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { el.classList.add('drawn'); o.disconnect(); } }), { threshold: 0.4 }).observe(el);
  }

  function init(root = document) {
    frames(root);
    root.querySelectorAll('[data-strip="scan"]').forEach(stripScan);
    root.querySelectorAll('[data-strip="flow"]').forEach(stripFlow);
    root.querySelectorAll('[data-strip="wave"]').forEach(stripWave);
    root.querySelectorAll('[data-pipeline]').forEach(pipeline);
    root.querySelectorAll('[data-growth]').forEach(growth);
  }
  window.LinoaBlueprint = { init, frames };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init()); else init();
})();
