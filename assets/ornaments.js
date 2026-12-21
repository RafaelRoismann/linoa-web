/*
 * Linoa — ornamentos visuais da landing: órbitas do hero, faixa de leituras,
 * réguas, instrumentos (rosa polar, campo de partículas, mostrador) e anel de texto.
 * São decorativos (aria-hidden). Canvas/SVG puros, pausam fora da tela e
 * respeitam prefers-reduced-motion.
 */
(function () {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const C = { ink: '28,36,32', lumen: '46,143,111', lumenInk: '36,113,90', glow: '111,224,181', amber: '242,201,76', graphite: '95,105,100' };
  const rgba = (c, a) => `rgba(${c},${a})`;
  const fmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function fit(cv) {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return { w, h, d };
  }
  function loop(el, draw) {
    let raf = 0, on = false, last = 0, t = 0;
    const tick = (now) => { const dt = Math.min(64, now - (last || now)); last = now; t += dt; draw(t, dt); if (on) raf = requestAnimationFrame(tick); };
    if (reduce) { draw(6000, 0); addEventListener('resize', () => draw(6000, 0)); return; }
    new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting && !on) { on = true; last = 0; raf = requestAnimationFrame(tick); }
      else if (!e.isIntersecting && on) { on = false; cancelAnimationFrame(raf); }
    })).observe(el);
    draw(0, 0);
  }
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => { pointer.x = e.clientX / innerWidth - 0.5; pointer.y = e.clientY / innerHeight - 0.5; }, { passive: true });

  // ---------- A. órbitas atrás do hero ----------
  function orbits(el) {
    const cv = document.createElement('canvas'); el.appendChild(cv);
    const ctx = cv.getContext('2d');
    const r0 = rng(5);
    const bodies = Array.from({ length: 9 }, (_, i) => ({ ring: 1 + (i % 5), a: r0() * 6.283, v: (0.00006 + r0() * 0.00012) * (i % 2 ? 1 : -1), s: 2 + r0() * 3, hot: i === 2 || i === 6 }));
    let px = 0, py = 0;
    loop(el, (t) => {
      const { w, h, d } = fit(cv);
      ctx.clearRect(0, 0, w, h);
      px += (pointer.x - px) * 0.04; py += (pointer.y - py) * 0.04;
      const cx = w * 0.5 + px * 26 * d, cy = h * 0.5 + py * 26 * d, R = Math.min(w, h) * 0.48, step = R / 5.4;
      // varredura radial
      const sweep = (t * 0.00025) % 6.283;
      const g = ctx.createConicGradient ? ctx.createConicGradient(sweep, cx, cy) : null;
      if (g) { g.addColorStop(0, rgba(C.glow, 0.16)); g.addColorStop(0.08, rgba(C.glow, 0)); g.addColorStop(1, rgba(C.glow, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.283); ctx.fill(); }
      // anéis
      for (let k = 1; k <= 5; k++) {
        ctx.beginPath(); ctx.arc(cx, cy, step * k, 0, 6.283);
        ctx.setLineDash(k % 2 ? [] : [2 * d, 6 * d]); ctx.lineWidth = d; ctx.strokeStyle = rgba(C.lumenInk, k === 5 ? 0.22 : 0.13); ctx.stroke();
      }
      ctx.setLineDash([]);
      // mostrador de graus no anel externo (gira devagar)
      const rot = t * 0.00002;
      for (let i = 0; i < 120; i++) {
        const a = rot + i / 120 * 6.283, big = i % 10 === 0, r1 = R + 4 * d, r2 = R + (big ? 14 : 7) * d;
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.strokeStyle = rgba(C.lumenInk, big ? 0.35 : 0.16); ctx.lineWidth = d; ctx.stroke();
      }
      // cruz central
      ctx.strokeStyle = rgba(C.lumenInk, 0.12); ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
      // corpos em órbita, com rastro
      for (const b of bodies) {
        const a = b.a + t * b.v, rr = step * b.ring, x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
        ctx.beginPath(); ctx.arc(cx, cy, rr, a - Math.sign(b.v) * 0.5, a, b.v < 0);
        ctx.strokeStyle = rgba(b.hot ? C.amber : C.lumen, 0.35); ctx.lineWidth = 1.4 * d; ctx.stroke();
        ctx.fillStyle = rgba(b.hot ? C.amber : C.lumen, 0.9); ctx.fillRect(x - b.s * d / 2, y - b.s * d / 2, b.s * d, b.s * d);
      }
    });
  }

  // ---------- B. faixa de leituras ----------
  function ticker(el) {
    const items = ['λ 600 nm', '37,0 °C', 't + 24 h', 'Ø médio 1,82 mm', '214 objetos', 'limiar 0,107', 'top-hat r = 10 px', 'confiança 0,94', 'DO 1,90', 'campo 20×', '2,2 quadros/s', 'placa 01 / 12', 'sem upload', 'CV 4,1 %', 'área 38,5 cm²'];
    const row = items.map((s) => `<span>${s}</span><i></i>`).join('');
    el.innerHTML = `<div class="ticker__track">${row}${row}</div>`;
  }

  // ---------- C1. rosa polar ----------
  function rose(el) {
    const svg = el.querySelector('svg'); const N = 36, S = 300, c = S / 2, r0 = 34, rM = 132, r = rng(19);
    let s = '';
    for (let k = 1; k <= 4; k++) s += `<circle cx="${c}" cy="${c}" r="${r0 + (rM - r0) * k / 4}" class="o-grid"/>`;
    for (let i = 0; i < N; i++) {
      const a0 = i / N * 6.283 - 1.5708, a1 = (i + 0.78) / N * 6.283 - 1.5708;
      const v = 0.25 + 0.75 * Math.pow(Math.sin(i / N * 6.283 * 2 + 0.6) * 0.5 + 0.5, 1.4) * (0.7 + r() * 0.3), rr = r0 + (rM - r0) * v;
      const p = (rad, a) => `${(c + Math.cos(a) * rad).toFixed(1)} ${(c + Math.sin(a) * rad).toFixed(1)}`;
      s += `<path class="o-petal${v > 0.85 ? ' hot' : ''}" style="--i:${i}" d="M${p(r0, a0)}L${p(rr, a0)}A${rr} ${rr} 0 0 1 ${p(rr, a1)}L${p(r0, a1)}A${r0} ${r0} 0 0 0 ${p(r0, a0)}Z"/>`;
    }
    s += `<circle cx="${c}" cy="${c}" r="${r0 - 8}" class="o-core"/>`;
    svg.setAttribute('viewBox', `0 0 ${S} ${S}`); svg.innerHTML = `<g class="o-spin">${s}</g>`;
    if (reduce) { el.classList.add('on'); return; }
    new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { el.classList.add('on'); o.disconnect(); } }), { threshold: 0.35 }).observe(el);
  }

  // ---------- C2. campo de partículas com mira ----------
  function field(el) {
    const cv = el.querySelector('canvas'), ctx = cv.getContext('2d'), out = el.querySelector('[data-xy]');
    const r = rng(23); const P = Array.from({ length: 70 }, () => ({ x: r(), y: r(), vx: 0, vy: 0, s: 1.5 + r() * 3.5 }));
    let mx = 0.62, my = 0.44, tx = mx, ty = my, user = false;
    el.addEventListener('pointermove', (e) => { const b = cv.getBoundingClientRect(); tx = (e.clientX - b.left) / b.width; ty = (e.clientY - b.top) / b.height; user = true; });
    el.addEventListener('pointerleave', () => { user = false; });
    loop(el, (t) => {
      const { w, h, d } = fit(cv);
      if (!user) { tx = 0.5 + Math.cos(t * 0.0004) * 0.3; ty = 0.5 + Math.sin(t * 0.00057) * 0.28; }
      mx += (tx - mx) * 0.08; my += (ty - my) * 0.08;
      ctx.clearRect(0, 0, w, h);
      let best = null, bd = 1e9;
      for (const p of P) {
        p.vx += (Math.random() - 0.5) * 0.00004; p.vy += (Math.random() - 0.5) * 0.00004; p.vx *= 0.985; p.vy *= 0.985;
        p.x = (p.x + p.vx + 1) % 1; p.y = (p.y + p.vy + 1) % 1;
        const dd = (p.x - mx) ** 2 + (p.y - my) ** 2; if (dd < bd) { bd = dd; best = p; }
      }
      // ligações próximas da mira
      ctx.lineWidth = d;
      for (const p of P) {
        const dd = Math.hypot(p.x - mx, (p.y - my) * h / w);
        if (dd < 0.18) { ctx.strokeStyle = rgba(C.lumen, 0.28 * (1 - dd / 0.18)); ctx.beginPath(); ctx.moveTo(p.x * w, p.y * h); ctx.lineTo(mx * w, my * h); ctx.stroke(); }
      }
      for (const p of P) {
        ctx.fillStyle = p === best ? rgba(C.amber, 1) : rgba(C.ink, 0.55);
        ctx.beginPath(); ctx.arc(p.x * w, p.y * h, p.s * d, 0, 6.283); ctx.fill();
      }
      // mira
      const X = mx * w, Y = my * h, L = 12 * d;
      ctx.strokeStyle = rgba(C.lumenInk, 0.8); ctx.beginPath();
      ctx.moveTo(X - L * 2, Y); ctx.lineTo(X - L * 0.6, Y); ctx.moveTo(X + L * 0.6, Y); ctx.lineTo(X + L * 2, Y);
      ctx.moveTo(X, Y - L * 2); ctx.lineTo(X, Y - L * 0.6); ctx.moveTo(X, Y + L * 0.6); ctx.lineTo(X, Y + L * 2); ctx.stroke();
      ctx.strokeRect(X - L * 0.6, Y - L * 0.6, L * 1.2, L * 1.2);
      if (best) { const bx = best.x * w, by = best.y * h, q = (best.s + 5) * d; ctx.strokeStyle = rgba(C.amber, 0.95); ctx.strokeRect(bx - q, by - q, q * 2, q * 2); }
      if (out) out.textContent = `x ${String(Math.round(mx * 1000)).padStart(4, '0')} · y ${String(Math.round(my * 1000)).padStart(4, '0')}`;
    });
  }

  // ---------- C3. mostrador ----------
  function gauge(el) {
    const svg = el.querySelector('svg'), num = el.querySelector('[data-val]');
    const S = 300, c = 160, R = 120, a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
    const pt = (rad, a) => `${(S / 2 + Math.cos(a) * rad).toFixed(1)} ${(c + Math.sin(a) * rad).toFixed(1)}`;
    let s = `<path class="o-arc" d="M${pt(R, a0)}A${R} ${R} 0 1 1 ${pt(R, a1)}"/>`;
    for (let i = 0; i <= 40; i++) { const a = a0 + (a1 - a0) * i / 40, big = i % 5 === 0; s += `<line class="o-tick${big ? ' big' : ''}" x1="${pt(R - 6, a).split(' ')[0]}" y1="${pt(R - 6, a).split(' ')[1]}" x2="${pt(R - (big ? 20 : 12), a).split(' ')[0]}" y2="${pt(R - (big ? 20 : 12), a).split(' ')[1]}"/>`; }
    s += `<path class="o-arc hot" pathLength="1" d="M${pt(R + 10, a0)}A${R + 10} ${R + 10} 0 1 1 ${pt(R + 10, a1)}"/>`;
    s += `<line class="o-needle" x1="${S / 2}" y1="${c}" x2="${S / 2 + R - 28}" y2="${c}"/><circle cx="${S / 2}" cy="${c}" r="5" class="o-hub"/>`;
    svg.setAttribute('viewBox', `0 0 ${S} 270`); svg.innerHTML = s;
    const needle = svg.querySelector('.o-needle'), hot = svg.querySelector('.o-arc.hot');
    loop(el, (t) => {
      const v = 0.62 + Math.sin(t * 0.0011) * 0.18 + Math.sin(t * 0.0037) * 0.06; // 0..1
      const a = a0 + (a1 - a0) * v;
      needle.setAttribute('transform', `rotate(${(a * 180 / Math.PI).toFixed(2)} ${S / 2} ${c})`);
      hot.style.strokeDasharray = `${v.toFixed(3)} 1`;
      if (num) num.textContent = fmt.format(30 + v * 10);
    });
  }

  // ---------- D. régua ----------
  function rulers(root) {
    root.querySelectorAll('[data-ruler]').forEach((el) => {
      el.innerHTML = '<span class="ruler__ticks"></span><span class="ruler__mark"></span>';
      if (reduce) { el.classList.add('on'); return; }
      new IntersectionObserver((es, o) => es.forEach((e) => { if (e.isIntersecting) { el.classList.add('on'); o.disconnect(); } }), { threshold: 0.6 }).observe(el);
    });
  }

  function init() {
    document.querySelectorAll('[data-orbits]').forEach(orbits);
    document.querySelectorAll('[data-ticker]').forEach(ticker);
    document.querySelectorAll('[data-rose]').forEach(rose);
    document.querySelectorAll('[data-field]').forEach(field);
    document.querySelectorAll('[data-gauge]').forEach(gauge);
    rulers(document);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
