/*
 * Linoa — detector clássico, 100% local (porta do Detector.swift do app para computador).
 *
 * 1. Tons de cinza já reduzidos para o tamanho de trabalho (feito no app).
 * 2. Fundo por abertura (objetos claros) ou fechamento (objetos escuros).
 * 3. Top-hat, limiar de Otsu ajustado pela sensibilidade.
 * 4. Componentes conectados (8-vizinhança), filtros de área, forma e borda.
 * 5. Confiança por preenchimento elíptico e contraste; fusões viram "revisar".
 *
 * Modo "pontos pequenos" (furos IPVL): fundo largo + limiar relativo ao ruído (MAD).
 *
 * Funciona como módulo comum (window.LinoaDetector) e como Web Worker.
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    polarity: 'auto',      // 'auto' | 'bright' | 'dark'
    sensitivity: 1.0,      // 0,5 (rigoroso) ... 1,5 (sensível)
    minSizeFrac: 0.005,
    maxSizeFrac: 0.12,
    maxAspect: 4,
    clumpFactor: 8,
    spotMode: false,
    noiseK: 4.5,
    minDiamPx: 3,
    reviewFill: 0.95,   // preenchimento elíptico abaixo disso vira "revisar"
  };

  const PRESETS = {
    colonias: {},
    celulas: { polarity: 'dark', minSizeFrac: 0.004, maxSizeFrac: 0.06, reviewFill: 0.9 },
    sementes: { polarity: 'dark', maxAspect: 4, minSizeFrac: 0.01, maxSizeFrac: 0.16, clumpFactor: 3.5, reviewFill: 0.8 },
    ipvl: { polarity: 'dark', minSizeFrac: 0.006, maxSizeFrac: 0.07, maxAspect: 1.9, clumpFactor: 2.5, reviewFill: 0.9 },
  };

  function settingsFor(kind, overrides) {
    return Object.assign({}, DEFAULTS, PRESETS[kind] || {}, overrides || {});
  }

  // ---------- utilidades ----------

  function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }

  /** RGBA (Uint8ClampedArray) → luminância 0…1 com suavização 3×3. */
  function toGray(rgba, w, h) {
    const n = w * h;
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      g[i] = (0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2]) / 255;
    }
    return boxBlur(g, w, h, 1);
  }

  /** Mín./máx. deslizante separável (fila monotônica), O(n). */
  function morph(a, w, h, r, isMin) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    const dq = new Int32Array(Math.max(w, h) + 1);
    const line = (src, off, stride, n, dst) => {
      let head = 0, tail = 0;
      for (let i = 0; i < n + r; i++) {
        if (i < n) {
          const v = src[off + i * stride];
          while (tail > head) {
            const last = src[off + dq[tail - 1] * stride];
            if (isMin ? last >= v : last <= v) tail--; else break;
          }
          dq[tail++] = i;
        }
        const j = i - r;
        if (j >= 0) {
          while (dq[head] < j - r) head++;
          dst[off + j * stride] = src[off + dq[head] * stride];
        }
      }
    };
    for (let y = 0; y < h; y++) line(a, y * w, 1, w, tmp);
    for (let x = 0; x < w; x++) line(tmp, x, w, h, out);
    return out;
  }
  const erode = (a, w, h, r) => morph(a, w, h, r, true);
  const dilate = (a, w, h, r) => morph(a, w, h, r, false);

  function boxBlur(a, w, h, r) {
    if (r <= 0) return a;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    const pass = (src, dst, start, stride, n) => {
      let acc = 0, cnt = 0;
      for (let i = 0; i < Math.min(n, r + 1); i++) { acc += src[start + i * stride]; cnt++; }
      for (let i = 0; i < n; i++) {
        dst[start + i * stride] = acc / cnt;
        const add = i + r + 1, rem = i - r;
        if (add < n) { acc += src[start + add * stride]; cnt++; }
        if (rem >= 0) { acc -= src[start + rem * stride]; cnt--; }
      }
    };
    for (let y = 0; y < h; y++) pass(a, tmp, y * w, 1, w);
    for (let x = 0; x < w; x++) pass(tmp, out, x, w, h);
    return out;
  }

  function otsu(v) {
    let maxV = 0;
    for (let i = 0; i < v.length; i++) if (v[i] > maxV) maxV = v[i];
    if (maxV <= 0) return 1;
    const bins = 256, hist = new Float64Array(bins);
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (x > 0) hist[Math.min(bins - 1, Math.floor(x / maxV * (bins - 1)))]++;
    }
    let total = 0, sumAll = 0;
    for (let i = 0; i < bins; i++) { total += hist[i]; sumAll += i * hist[i]; }
    let sumB = 0, wB = 0, best = 0, bestI = 0;
    for (let i = 0; i < bins; i++) {
      wB += hist[i];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += i * hist[i];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestI = i; }
    }
    return bestI / (bins - 1) * maxV;
  }

  function robustStats(v) {
    const step = Math.max(1, Math.floor(v.length / 60000));
    const s = [];
    for (let i = 0; i < v.length; i += step) s.push(v[i]);
    s.sort((a, b) => a - b);
    const med = s[s.length >> 1];
    const d = s.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
    return [med, Math.max(0.004, d[d.length >> 1] * 1.4826)];
  }

  /** Componentes conectados acima de `hi`, crescendo enquanto > `lo`. */
  function components(sig, w, h, hi, lo) {
    const n = w * h;
    const labels = new Int32Array(n);
    const stack = new Int32Array(n);
    const comps = [];
    let next = 1;
    for (let start = 0; start < n; start++) {
      if (sig[start] < hi || labels[start] !== 0) continue;
      const c = { minX: w, minY: h, maxX: 0, maxY: 0, area: 0, sum: 0, peak: 0,
        sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, border: false };
      let sp = 0;
      labels[start] = next; stack[sp++] = start;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        const v = sig[p];
        c.area++; c.sum += v; if (v > c.peak) c.peak = v;
        c.sx += x; c.sy += y; c.sxx += x * x; c.syy += y * y; c.sxy += x * y;
        if (x < c.minX) c.minX = x; if (x > c.maxX) c.maxX = x;
        if (y < c.minY) c.minY = y; if (y > c.maxY) c.maxY = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) c.border = true;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
            const q = ny * w + nx;
            if (labels[q] === 0 && sig[q] > lo) { labels[q] = next; stack[sp++] = q; }
          }
        }
      }
      comps.push(c);
      next++;
    }
    return comps;
  }

  /** Preenchimento em relação à elipse dos momentos: ≈1 para círculos/elipses. */
  function ellipseFill(c) {
    const a = c.area;
    const mx = c.sx / a, my = c.sy / a;
    const cxx = c.sxx / a - mx * mx + 1 / 12;
    const cyy = c.syy / a - my * my + 1 / 12;
    const cxy = c.sxy / a - mx * my;
    const det = Math.max(1e-6, cxx * cyy - cxy * cxy);
    return Math.max(0, 1 - Math.abs(a / (4 * Math.PI * Math.sqrt(det)) - 1));
  }

  // ---------- pipelines ----------

  function runRegular(g, w, h, bright, s) {
    const minSide = Math.min(w, h);
    const r = Math.max(6, Math.floor(Math.max(w, h) / 22));
    const bg = bright ? dilate(erode(g, w, h, r), w, h, r) : erode(dilate(g, w, h, r), w, h, r);
    const top = new Float32Array(w * h);
    for (let i = 0; i < top.length; i++) top[i] = bright ? g[i] - bg[i] : bg[i] - g[i];

    const t = Math.max(otsu(top), 0.035);
    const factor = Math.max(0.4, Math.min(1.6, 2.0 - s.sensitivity));
    const thr = t * factor;
    // limiar estrito (> thr): usa hi ligeiramente acima para casar com o Swift
    const comps = components(top, w, h, thr + 1e-7, thr);

    const minArea = Math.max(8, Math.pow(minSide * s.minSizeFrac, 2));
    const maxArea = Math.pow(minSide * s.maxSizeFrac, 2);
    const cands = [];
    for (const c of comps) {
      const a = c.area;
      if (a < minArea || a > maxArea || c.border) continue;
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      if (Math.max(bw, bh) / Math.min(bw, bh) > s.maxAspect) continue;
      if (a / (Math.PI / 4 * bw * bh) < 0.35) continue;
      cands.push({ c, fill: ellipseFill(c) });
    }
    if (!cands.length) return { dets: [], score: 0 };
    const areas = cands.map((x) => x.c.area).sort((a, b) => a - b);
    const median = areas[areas.length >> 1];

    let score = 0;
    const dets = cands.map(({ c, fill }) => {
      const a = c.area;
      const meanV = c.sum / a;
      const contrast = Math.min(1, Math.max(0, (meanV - thr) / (thr * 1.5)));
      const shape = smoothstep(s.reviewFill - 0.05, s.reviewFill + 0.04, fill);
      let conf = 0.6 + 0.25 * shape + 0.14 * contrast;
      const clump = a > s.clumpFactor * median && cands.length >= 5;
      let status = 'detected';
      if (clump || fill < s.reviewFill) { status = 'review'; conf = Math.min(conf, 0.68); }
      if (conf < 0.75) status = 'review';
      conf = Math.round(Math.min(0.99, conf) * 100) / 100;
      score += status === 'detected' ? conf : 0.25 * conf;
      return { x: c.minX - 1, y: c.minY - 1, w: c.maxX - c.minX + 3, h: c.maxY - c.minY + 3,
        area: a, confidence: conf, status };
    });
    return { dets, score };
  }

  function runSpots(g, w, h, bright, s) {
    const n = w * h;
    const minSide = Math.min(w, h);
    const maxDiam = Math.max(10, minSide * s.maxSizeFrac);
    const minDiam = Math.max(s.minDiamPx, minSide * s.minSizeFrac * 1.4);
    const r = Math.max(3, Math.round(maxDiam * 0.75));
    let bg = bright ? dilate(erode(g, w, h, r), w, h, r) : erode(dilate(g, w, h, r), w, h, r);
    bg = boxBlur(boxBlur(bg, w, h, r), w, h, r);
    let sig = new Float32Array(n);
    for (let i = 0; i < n; i++) sig[i] = bright ? g[i] - bg[i] : bg[i] - g[i];
    sig = boxBlur(sig, w, h, Math.max(1, Math.round(minDiam / 5)));
    const [med, sigma] = robustStats(sig);
    const k = s.noiseK * Math.max(0.4, Math.min(1.6, 2.0 - s.sensitivity));
    const hi = med + k * sigma, lo = med + 0.65 * k * sigma;
    const spots = components(sig, w, h, hi, lo);

    const minArea = Math.PI / 4 * minDiam * minDiam;
    const maxArea = Math.PI / 4 * maxDiam * maxDiam * 1.8;
    const kept = [];
    for (const c of spots) {
      const a = c.area;
      if (c.border || a < minArea || a > maxArea) continue;
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      if (Math.max(bw, bh) / Math.min(bw, bh) > s.maxAspect) continue;
      const fill = ellipseFill(c);
      if (a >= 20 && fill < 0.7) continue;
      kept.push({ c, fill });
    }
    let score = 0;
    for (const { c } of kept) { const z = Math.min(40, (c.peak - med) / sigma); score += z * z; }
    if (!kept.length) return { dets: [], score };
    const median = kept.map((k) => k.c.area).sort((a, b) => a - b)[kept.length >> 1];
    const typical = Math.PI / 4 * maxDiam * maxDiam / 1.8;
    const dets = kept.map(({ c, fill }) => {
      const a = c.area;
      const snr = (c.peak - med) / (hi - med);
      const contrast = Math.min(1, (snr - 1) / 1.5);
      const shape = a < 20 ? 0.8 : smoothstep(0.8, 0.97, fill);
      let conf = 0.62 + 0.2 * shape + 0.17 * contrast;
      const clump = (a > s.clumpFactor * median && kept.length >= 5) || a > typical;
      let status = 'detected';
      if (clump || (a >= 20 && fill < 0.85)) { status = 'review'; conf = Math.min(conf, 0.68); }
      if (conf < 0.72) status = 'review';
      conf = Math.round(Math.min(0.99, conf) * 100) / 100;
      return { x: c.minX - 1, y: c.minY - 1, w: c.maxX - c.minX + 3, h: c.maxY - c.minY + 3,
        area: a, confidence: conf, status };
    });
    return { dets, score };
  }

  /**
   * rgba: Uint8ClampedArray da imagem de trabalho (w×h); scale = original / trabalho.
   * Retorna detecções em pixels da imagem original.
   */
  function detect(rgba, w, h, scale, settings) {
    const s = Object.assign({}, DEFAULTS, settings || {});
    const t0 = (root.performance || Date).now();
    const g = toGray(rgba, w, h);
    const run = (bright) => (s.spotMode ? runSpots : runRegular)(g, w, h, bright, s);
    let out, used = s.polarity;
    if (s.polarity === 'bright') out = run(true);
    else if (s.polarity === 'dark') out = run(false);
    else {
      const b = run(true), d = run(false);
      if (b.score >= d.score) { out = b; used = 'bright'; } else { out = d; used = 'dark'; }
    }
    const dets = out.dets.map((d, i) => ({
      id: i + 1,
      x: d.x * scale, y: d.y * scale, w: d.w * scale, h: d.h * scale,
      area: d.area * scale * scale, confidence: d.confidence, status: d.status,
    }));
    const elapsedMs = (root.performance || Date).now() - t0;
    return { detections: dets, elapsedMs, polarityUsed: used };
  }

  /**
   * Etapas intermediárias do pipeline regular, para visualização (site e app).
   * Devolve a imagem em cinza, o realce (top-hat), o limiar de Otsu, a máscara e os componentes.
   */
  function explain(rgba, w, h, settings) {
    const s = Object.assign({}, DEFAULTS, settings || {});
    const g = toGray(rgba, w, h);
    const bright = s.polarity !== 'dark';
    const r = Math.max(6, Math.floor(Math.max(w, h) / 22));
    const bg = bright ? dilate(erode(g, w, h, r), w, h, r) : erode(dilate(g, w, h, r), w, h, r);
    const top = new Float32Array(w * h);
    let maxT = 0;
    for (let i = 0; i < top.length; i++) { top[i] = bright ? g[i] - bg[i] : bg[i] - g[i]; if (top[i] > maxT) maxT = top[i]; }
    const thr = Math.max(otsu(top), 0.035) * Math.max(0.4, Math.min(1.6, 2.0 - s.sensitivity));
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = top[i] > thr ? 1 : 0;
    const comps = components(top, w, h, thr + 1e-7, thr);
    return { gray: g, background: bg, top, maxTop: maxT, threshold: thr, radius: r, mask, components: comps.length };
  }

  const api = { detect, explain, settingsFor, PRESETS, DEFAULTS };
  root.LinoaDetector = api;

  // Modo Web Worker
  if (typeof root.document === 'undefined' && typeof root.postMessage === 'function' && typeof root.importScripts === 'function') {
    root.onmessage = (e) => {
      const { id, rgba, w, h, scale, settings } = e.data;
      try {
        root.postMessage({ id, ok: true, result: detect(rgba, w, h, scale, settings) });
      } catch (err) {
        root.postMessage({ id, ok: false, error: String(err && err.message || err) });
      }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
