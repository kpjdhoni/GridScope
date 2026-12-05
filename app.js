(function () {
  'use strict';
  const E = GS.Engine, $ = id => document.getElementById(id);
  const tick = () => new Promise(r => setTimeout(r, 30));
  const api = async (path, body) => { await tick(); return E.route(path, body); };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  let META = null;
  const COLORS = () => META.colors;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (v, d = 3) => (v === null || v === undefined || Number.isNaN(v)) ? '–' : Number(v).toFixed(d);
  const PL = { displaylogo: false, responsive: true };
  const lay = (o) => Object.assign({ margin: { l: 44, r: 12, t: 8, b: 40 }, paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: '#f4f5f0', font: { family: 'system-ui,sans-serif', size: 12, color: '#1d2019' }, legend: { orientation: 'h', y: -0.18 } }, o);
  const palette = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#6f7782', '#b8400f', '#00a5b5', '#8a5a00', '#7a3fa0', '#3f7f9f', '#a05a5a', '#5a8a3a', '#c0408a', '#4a4a9a', '#9a9a2a', '#2a9a8a', '#aa6a2a'];
  const fresh = id => { const el = $(id); try { Plotly.purge(el); } catch (e) {} el.innerHTML = ''; };
  const busy = (btn, on, txt) => { if (!btn) return; if (on) { btn.dataset.t = btn.textContent; btn.textContent = txt || 'Running…'; btn.disabled = true; } else { btn.textContent = btn.dataset.t || btn.textContent; btn.disabled = false; } };
  const safe = async (fn, msgEl, btn) => {
    msgEl.textContent = ''; msgEl.className = 'msg'; busy(btn, true);
    try { await fn(); } catch (e) { msgEl.textContent = e && e.message ? e.message : String(e); console.error(e); }
    finally { busy(btn, false); }
  };

  /* ---------------- tabs */
  const TABS = [['tab-an', 'view-an'], ['tab-ex', 'view-ex'], ['tab-rp', 'view-rp']];
  function showTab(id) {
    TABS.forEach(([t, v]) => { $(t).setAttribute('aria-selected', t === id); $(v).hidden = t !== id; });
    setTimeout(() => { ['map-an', 'map-ex', 'map-rp', 'plot-elbow', 'plot-sil', 'plot-j'].forEach(p => { const el = $(p); if (el && el.data && el.offsetParent) Plotly.Plots.resize(el); }); drawScope(); drawSpectrum(); }, 30);
    if (id === 'tab-ex') initExplorer();
  }
  TABS.forEach(([t]) => $(t).addEventListener('click', () => showTab(t)));
  function seg(a, b, cb) { [a, b].forEach(x => $(x).addEventListener('click', () => { [a, b].forEach(y => { $(y).classList.toggle('on', y === x); $(y).setAttribute('aria-pressed', y === x); }); cb(x); })); }

  /* ================= ANALYZER ================= */
  const SL = {
    Normal: [], 
    Sag: [['depth', 'Voltage during the sag (per unit)', 0.1, 0.88, 0.01, 0.5, v => v.toFixed(2)], ['start', 'Starts at (s)', 0.0, 0.14, 0.005, 0.04, v => v.toFixed(3)], ['dur', 'Lasts (s)', 0.04, 0.18, 0.005, 0.1, v => v.toFixed(3)]],
    Swell: [['depth', 'Voltage during the swell (per unit)', 1.12, 1.7, 0.01, 1.35, v => v.toFixed(2)], ['start', 'Starts at (s)', 0.0, 0.14, 0.005, 0.04, v => v.toFixed(3)], ['dur', 'Lasts (s)', 0.04, 0.18, 0.005, 0.1, v => v.toFixed(3)]],
    Interruption: [['depth', 'Residual voltage (per unit)', 0.0, 0.08, 0.005, 0.02, v => v.toFixed(3)], ['start', 'Starts at (s)', 0.0, 0.14, 0.005, 0.04, v => v.toFixed(3)], ['dur', 'Lasts (s)', 0.04, 0.18, 0.005, 0.1, v => v.toFixed(3)]],
    Harmonics: [['thd', 'Harmonic content (THD, fraction)', 0.05, 0.25, 0.005, 0.14, v => (v * 100).toFixed(1) + ' %']],
    Transient: [['a_tr', 'Spike height (per unit)', 0.3, 1.5, 0.05, 0.8, v => v.toFixed(2)], ['f_tr', 'Ringing frequency (Hz)', 400, 2600, 50, 1200, v => v.toFixed(0)], ['tau', 'Decay time (ms)', 0.0012, 0.0045, 0.0001, 0.0025, v => (v * 1000).toFixed(1)], ['start', 'Starts at (s)', 0.02, 0.15, 0.005, 0.06, v => v.toFixed(3)]],
    Flicker: [['d_mod', 'Modulation depth', 0.03, 0.12, 0.005, 0.07, v => (v * 100).toFixed(1) + ' %'], ['f_mod', 'Modulation frequency (Hz)', 4, 24, 0.5, 10, v => v.toFixed(1)]],
    Notch: [['notch_depth', 'Notch depth', 0.25, 0.85, 0.01, 0.6, v => v.toFixed(2)], ['notch_w', 'Notch width (µs)', 0.00012, 0.0006, 0.00001, 0.0003, v => (v * 1e6).toFixed(0)]]
  };
  const HINTS = {
    Normal: 'A clean 50 Hz sine with the small harmonics every real grid has.', Sag: 'RMS drops to 10–90 % of nominal for a few cycles, typically a remote fault or a motor start.',
    Swell: 'RMS rises above 110 % for a few cycles, typically a load switching off.', Interruption: 'Supply almost disappears (below 10 %).',
    Harmonics: 'Extra 3rd, 5th, 7th and higher components distort the sine, typical of rectifiers and drives.', Transient: 'A short, fast oscillation that dies away quickly, typically a capacitor switching.',
    Flicker: 'The amplitude wobbles slowly (a few to 25 Hz), which makes lamps flicker.', Notch: 'Narrow dips repeated six times a cycle, caused by phase-controlled converters.'
  };
  const A = { kind: 'Normal', seed: 1, vals: {}, res: null, sel: 0, source: 'gen', fileText: null, fileName: '' };

  function buildEventButtons() {
    const w = $('event-buttons'); w.innerHTML = '';
    META.events.forEach(ev => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', ev === A.kind);
      b.innerHTML = `<i style="background:${COLORS()[ev]}"></i>${ev}`;
      b.addEventListener('click', () => { A.kind = ev; resetVals(); buildEventButtons(); buildSliders(); runGen(); });
      w.appendChild(b);
    });
    $('event-hint').textContent = HINTS[A.kind];
  }
  function resetVals() { A.vals = {}; (SL[A.kind] || []).forEach(s => A.vals[s[0]] = s[5]); }
  function buildSliders() {
    const w = $('sliders'); w.innerHTML = '';
    (SL[A.kind] || []).forEach(([key, label, mn, mx, st, , f]) => {
      const d = document.createElement('div'); d.className = 'slider';
      d.innerHTML = `<label for="sl-${key}">${label} <output id="o-${key}">${f(A.vals[key])}</output></label><input type="range" id="sl-${key}" min="${mn}" max="${mx}" step="${st}" value="${A.vals[key]}">`;
      w.appendChild(d);
      const inp = d.querySelector('input'); inp.addEventListener('input', () => { A.vals[key] = +inp.value; $('o-' + key).textContent = f(+inp.value); });
      inp.addEventListener('change', runGen);
    });
  }
  const noiseLabel = () => $('o-noise').textContent = (+$('s-noise').value * 100).toFixed(1) + ' %';
  const extraLabel = () => $('o-extra').textContent = (+$('s-extra').value).toFixed(1) + ' %';
  async function runGen() {
    if (A.source !== 'gen') return;
    await safe(async () => {
      const r = await api('/api/analyze', { mode: 'generate', kind: A.kind, feeder: $('feeder').value, seed: A.seed, params: A.vals, noise: +$('s-noise').value, extra_thd: +$('s-extra').value });
      A.res = r; A.sel = 0; $('strip-wrap').hidden = true; showWindow();
    }, $('a-msg'));
  }
  function randomise() {
    (SL[A.kind] || []).forEach(s => { const [key, , mn, mx, st, , f] = s; const v = Math.round((mn + Math.random() * (mx - mn)) / st) * st; A.vals[key] = +v.toFixed(5); });
    buildSliders(); A.seed = 1 + Math.floor(Math.random() * 99999); runGen();
  }

  function showWindow() {
    const w = A.res.windows[A.sel], c = COLORS()[w.name];
    $('r-name').textContent = w.name.toUpperCase(); $('r-name').style.borderLeft = `10px solid ${c}`;
    const typical = w.ratio <= 1.0;
    const v = $('r-verdict');
    v.className = 'verdict ' + (typical ? 'ok' : 'warn');
    v.textContent = typical ? `This window sits inside the usual spread of ${w.name} windows from training.` :
      `This window is ${w.ratio.toFixed(2)}× farther from the ${w.name} centre than 95 % of training windows. It is the closest match, but treat it as an unusual example.`;
    $('r-dist').textContent = fmt(w.distance, 2); $('r-ratio').textContent = fmt(w.ratio, 2); $('r-purity').textContent = (w.purity * 100).toFixed(1) + ' %';
    const mx = Math.max(...w.dists), mn = Math.min(...w.dists);
    $('r-bars').innerHTML = META.clusters.map((cl, j) => ({ cl, d: w.dists[j] })).sort((a, b) => a.d - b.d).map(({ cl, d }) =>
      `<div class="bar ${cl.id === w.cluster ? 'win' : ''}"><span>${cl.name}</span><span class="t"><b style="width:${Math.max(3, 100 * (1 - (d - mn) / (mx - mn + 1e-9)) * 0.97)}%;background:${COLORS()[cl.name]}"></b></span><span>${d.toFixed(2)}</span></div>`).join('');
    const D = GS.DSP, rows = D.FEATURES.map(n => `<tr><td>${n}</td><td>${fmt(w.raw[n], 3)}</td><td class="d">${esc(D.DESCRIPTIONS[n] || '')}</td></tr>`).join('');
    $('r-meas').innerHTML = `<thead><tr><th>Feature</th><th>Value</th><th style="text-align:left">Meaning</th></tr></thead><tbody>${rows}</tbody>`;
    $('win-label').textContent = A.res.windows.length > 1 ? `window ${A.sel + 1} of ${A.res.windows.length} · starts at ${(w.start_s || 0).toFixed(2)} s` : (A.res.info.source === 'generated' ? 'generated, 0.2 s (10 cycles)' : '');
    $('spec-label').textContent = `THD ${fmt(w.raw.thd, 2)} %`; $('map-label').textContent = '';
    drawScope(); drawSpectrum(); drawMapAn();
  }

  function drawScope() {
    const cv = $('scope'); if (!cv || !A.res || cv.offsetParent === null) return;
    const w = A.res.windows[A.sel], dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.scale(dpr, dpr);
    g.fillStyle = css('--screen'); g.fillRect(0, 0, W, H);
    const L = 44, R = 10, T = 12, B = 26, pw = W - L - R, ph = H - T - B, x = w.samples, ymax = Math.max(1.6, ...x.map(Math.abs)) * 1.05;
    g.strokeStyle = css('--grid'); g.lineWidth = 1; g.fillStyle = '#9d8a6a'; g.font = '11px ' + css('--mono'); g.textAlign = 'right';
    for (let i = -4; i <= 4; i++) { const yv = ymax * i / 4, y = T + ph * (0.5 - yv / (2 * ymax)); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.fillText(yv.toFixed(1), L - 6, y + 4); }
    g.textAlign = 'center';
    for (let i = 0; i <= 10; i++) { const xx = L + pw * i / 10; g.beginPath(); g.moveTo(xx, T); g.lineTo(xx, T + ph); g.stroke(); g.fillText((i * 20).toString(), xx, H - 8); }
    g.textAlign = 'left'; g.fillText('ms', L + pw - 14, H - 8);
    g.save(); g.strokeStyle = '#ffffff22'; g.setLineDash([4, 4]); [1.414, -1.414].forEach(v => { const y = T + ph * (0.5 - v / (2 * ymax)); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); }); g.restore();
    g.strokeStyle = css('--trace'); g.lineWidth = 1.6; g.shadowColor = css('--trace'); g.shadowBlur = 6; g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i < x.length; i++) { const xx = L + pw * i / (x.length - 1), y = T + ph * (0.5 - x[i] / (2 * ymax)); i ? g.lineTo(xx, y) : g.moveTo(xx, y); }
    g.stroke();
  }
  function drawSpectrum() {
    const cv = $('spectrum'); if (!cv || !A.res || cv.offsetParent === null) return;
    const w = A.res.windows[A.sel], s = w.spec, dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    const L = 40, R = 8, T = 10, B = 24, pw = W - L - R, ph = H - T - B, n = s.length, mx = Math.max(10, ...s.slice(1)) * 1.15, bw = pw / n;
    g.font = '11px ' + css('--mono'); g.fillStyle = '#5d6256'; g.strokeStyle = '#d4d6cd'; g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const y = T + ph * (1 - i / 4); g.beginPath(); g.moveTo(L, y); g.lineTo(L + pw, y); g.stroke(); g.fillText((mx * i / 4).toFixed(0), L - 5, y + 4); }
    g.textAlign = 'center';
    for (let i = 1; i < n; i++) {
      const h = Math.min(ph, ph * s[i] / mx), x0 = L + bw * i + bw * 0.15;
      g.fillStyle = (i % 2 === 1 && i > 1) ? css('--signal') : '#6f7782'; g.fillRect(x0, T + ph - h, bw * 0.7, h);
      if (i <= 25 && (i % 2 === 1 || n < 20)) g.fillText(i, x0 + bw * 0.35, H - 8);
    }
    g.textAlign = 'left'; g.fillStyle = '#5d6256'; g.fillText('% of fundamental, by harmonic number', L + 6, T + 10);
  }
  function drawMapAn() {
    const tm = META.train, traces = [];
    META.clusters.forEach(cl => {
      const ix = tm.c.map((c, i) => c === cl.id ? i : -1).filter(i => i >= 0);
      traces.push({ x: ix.map(i => tm.p[i][0]), y: ix.map(i => tm.p[i][1]), mode: 'markers', type: 'scattergl', name: cl.name, marker: { size: 4, color: COLORS()[cl.name], opacity: 0.55 }, hoverinfo: 'name' });
    });
    META.centroids.forEach((c, j) => traces.push({ x: [c[0]], y: [c[1]], mode: 'markers', type: 'scatter', showlegend: false, hoverinfo: 'text', text: META.clusters[j].name + ' centre', marker: { symbol: 'x', size: 11, color: '#111', line: { width: 2, color: '#fff' } } }));
    const w = A.res.windows[A.sel];
    if (A.res.windows.length > 1) traces.push({ x: A.res.windows.map(q => q.pca[0]), y: A.res.windows.map(q => q.pca[1]), mode: 'markers', name: 'record windows', marker: { size: 6, color: 'rgba(0,0,0,0)', line: { width: 1.2, color: '#111' } } });
    traces.push({ x: [w.pca[0]], y: [w.pca[1]], mode: 'markers', name: 'this window', marker: { symbol: 'star', size: 18, color: '#ffe14a', line: { width: 2, color: '#111' } } });
    Plotly.react('map-an', traces, lay({ xaxis: { title: `PC1 (${(META.explained[0] * 100).toFixed(0)} % of spread)`, zeroline: false }, yaxis: { title: `PC2 (${(META.explained[1] * 100).toFixed(0)} %)`, zeroline: false } }), PL);
  }

  function showRecord(r) {
    A.res = r; A.sel = 0; $('strip-wrap').hidden = r.windows.length < 2;
    if (r.windows.length > 1) {
      $('strip').innerHTML = r.windows.map((w, i) => `<button type="button" role="option" aria-selected="${i === 0}" data-i="${i}" title="${(w.start_s).toFixed(2)} s · ${w.name}" style="background:${COLORS()[w.name]}"></button>`).join('');
      $('strip-range').textContent = `${r.windows.length} windows · ${(r.windows.length * 0.2).toFixed(1)} s`;
      const seen = [...new Set(r.windows.map(w => w.name))];
      $('strip-legend').innerHTML = seen.map(n => `<span><i style="background:${COLORS()[n]}"></i>${n} (${r.windows.filter(w => w.name === n).length})</span>`).join('');
      const first = r.windows.findIndex(w => w.name !== 'Normal'); A.sel = first >= 0 ? first : 0;
      [...$('strip').children].forEach((b, i) => b.setAttribute('aria-selected', i === A.sel));
    }
    const m = $('a-msg'); m.className = 'msg info'; m.textContent = (r.notes || []).join(' ');
    showWindow();
  }
  $('strip').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; A.sel = +b.dataset.i; [...$('strip').children].forEach((x, i) => x.setAttribute('aria-selected', i === A.sel)); showWindow(); });

  async function analyzeFile() {
    await safe(async () => {
      const r = await api('/api/analyze', { mode: 'upload', text: A.fileText, fs: +$('up-fs').value || 0, f0: +$('up-f0').value, ref: $('up-ref').value, vnom: +$('up-vnom').value });
      showRecord(r);
    }, $('a-msg'), $('btn-analyze-file'));
  }
  function readFile(file, cb) {
    if (file.size > 25 * 1024 * 1024) { $('a-msg').className = 'msg'; $('a-msg').textContent = 'That file is larger than 25 MB.'; return; }
    const fr = new FileReader(); fr.onload = () => cb(String(fr.result)); fr.onerror = () => { $('a-msg').textContent = 'Could not read that file.'; }; fr.readAsText(file);
  }
  function setFile(name, text) { A.fileText = text; A.fileName = name; $('file-name').textContent = name; $('btn-analyze-file').disabled = false; }
  function wireDrop(dropId, inputId, handler) {
    const d = $(dropId), i = $(inputId);
    i.addEventListener('change', () => { if (i.files[0]) handler(i.files[0]); });
    ['dragenter', 'dragover'].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => d.addEventListener(ev, e => { e.preventDefault(); d.classList.remove('over'); }));
    d.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handler(f); });
  }

  /* ================= EXPLORER ================= */
  const X = { token: null, info: null, pretty: {}, sourceKind: 'built', last: null, plot3: false, inited: false };
  async function initExplorer() { if (X.inited) return; X.inited = true; await loadBuiltin(); }
  async function loadBuiltin() {
    await safe(async () => {
      const r = await api('/api/builtin', {}); X.pretty = r.pretty; setFrame(r, true);
      $('ds-summary').textContent = `${r.rows.toLocaleString()} unique windows after removing duplicates, 11 engineered model features plus the measured features. The event_type column is the answer key and is never used for clustering.`;
    }, $('x-msg'));
  }
  function setFrame(r, builtin) {
    X.token = r.token; X.info = r;
    const lab = $('x-label'); lab.innerHTML = '<option value="">No labels</option>' + r.columns.filter(c => c.label_ok).map(c => `<option value="${esc(c.name)}">${esc(c.name)} (${c.nunique} values)</option>`).join('');
    lab.value = builtin ? 'event_type' : '';
    const num = r.columns.filter(c => c.numeric);
    $('feat-list').innerHTML = num.map(c => `<label><input type="checkbox" value="${esc(c.name)}" ${r.default_features.includes(c.name) ? 'checked' : ''}><span>${esc(c.name)}<small>${esc(X.pretty[c.name] || (c.missing ? c.missing + ' missing' : ''))}</small></span></label>`).join('');
    $('x-metrics').hidden = true;
  }
  const checked = () => [...$('feat-list').querySelectorAll('input:checked')].map(i => i.value);
  function setChecks(fn) { $('feat-list').querySelectorAll('input').forEach(i => i.checked = fn(i.value)); }

  async function runCluster() {
    await safe(async () => {
      const auto = $('x-auto').checked;
      const body = { token: X.token, features: checked(), scale: $('x-scale').value, logskew: $('x-log').checked, k: auto ? 'auto' : +$('x-k').value, seed: +$('x-seed').value, label_col: $('x-label').value || null, scan: true };
      const r = await api('/api/cluster', body); X.last = r; if (r.metrics.auto) $('x-k').value = r.metrics.k;
      renderCluster(r);
    }, $('x-msg'), $('btn-run'));
  }
  function renderCluster(r) {
    const m = r.metrics, L = $('x-metrics'); L.hidden = false;
    const cell = (a, b, tip) => `<div title="${tip}"><small>${a}</small><b>${b}</b></div>`;
    L.innerHTML = cell('Clusters', m.k + (m.auto ? ' (auto)' : ''), 'Number of groups') + cell('Inertia', m.inertia.toFixed(1), 'Sum of squared distances to the centre. Lower is tighter.') +
      cell('Silhouette', m.silhouette.toFixed(3), 'Between −1 and 1. Higher means better separated.') + cell('Davies-Bouldin', m.davies_bouldin.toFixed(3), 'Lower is better.') +
      cell('Calinski-Harabasz', m.calinski_harabasz.toFixed(0), 'Higher is better.') + cell('Iterations', m.iterations, 'Rounds the best run needed to settle.') +
      (r.validation ? cell('ARI', r.validation.ARI.toFixed(3), 'Agreement with your labels, 1 is perfect, 0 is chance.') + cell('Purity', (r.validation.purity * 100).toFixed(1) + ' %', 'Share of points whose cluster’s majority label matches their own.') : '');
    drawExMap(); 
    const ex = r.explained; $('x-explained').textContent = `The map uses the first principal components of the scaled data. PC1 holds ${(ex[0] * 100).toFixed(0)} % of the spread, PC2 ${(ex[1] * 100).toFixed(0)}%${ex[2] ? ', PC3 ' + (ex[2] * 100).toFixed(0) + ' %' : ''}.${r.points.sampled ? ' A random sample of 6,000 points is drawn.' : ''}`;
    // curves
    $('x-curves-card').hidden = !r.curve.length;
    if (r.curve.length) {
      const ks = r.curve.map(c => c.k);
      Plotly.react('plot-elbow', [{ x: ks, y: r.curve.map(c => c.inertia), mode: 'lines+markers', line: { color: '#2a78d6' } }, { x: [m.k], y: [(r.curve.find(c => c.k === m.k) || {}).inertia], mode: 'markers', marker: { size: 13, color: '#b8400f' }, hoverinfo: 'skip' }], lay({ showlegend: false, xaxis: { title: 'k', dtick: 1 }, yaxis: { title: 'inertia' } }), PL);
      Plotly.react('plot-sil', [{ x: ks, y: r.curve.map(c => c.silhouette), mode: 'lines+markers', line: { color: '#1baf7a' } }, { x: [m.k], y: [(r.curve.find(c => c.k === m.k) || {}).silhouette], mode: 'markers', marker: { size: 13, color: '#b8400f' }, hoverinfo: 'skip' }], lay({ showlegend: false, xaxis: { title: 'k', dtick: 1 }, yaxis: { title: 'silhouette' } }), PL);
    }
    // table
    $('x-table-card').hidden = false;
    const f = r.features, head = '<thead><tr><th>Cluster</th><th>Rows</th><th>Share</th>' + f.map(n => `<th title="${esc(X.pretty[n] || '')}">${esc(n)}</th>`).join('') + '</tr></thead>';
    $('x-table').innerHTML = `<table>${head}<tbody>${r.table.map(t => `<tr><td><span class="cdot" style="background:${palette[t.cluster % palette.length]}"></span>${t.cluster}</td><td>${t.size.toLocaleString()}</td><td>${(t.share * 100).toFixed(1)} %</td>${f.map(n => `<td>${fmt(t.centroid[n], 3)}</td>`).join('')}</tr>`).join('')}</tbody></table><p class="hint">Cluster averages are shown in the original units of each feature, before scaling.</p>`;
    $('btn-dl').hidden = !r.csv;
    // validation
    const v = r.validation; $('x-valid-card').hidden = !v;
    if (v) {
      const ct = v.crosstab;
      $('x-valid').innerHTML = `<div class="lcd-row" style="padding:0;margin-bottom:10px">${[['ARI', v.ARI], ['NMI', v.NMI], ['Homogeneity', v.homogeneity], ['Completeness', v.completeness], ['Purity', v.purity]].map(([a, b]) => `<div><small>${a}</small><b>${b.toFixed(3)}</b></div>`).join('')}</div>
      <div class="table-scroll"><table><thead><tr><th>${esc(v.column)} \\ cluster</th>${ct.cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${ct.rows.map((rw, i) => `<tr><td>${esc(rw)}</td>${ct.values[i].map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="hint">Labels were not used by K-Means. This only compares the groups it found with your column.</p>`;
    }
    // prep
    const p = r.info, items = [`${p.rows_in.toLocaleString()} rows in, ${p.rows_used.toLocaleString()} used.`];
    if (p.duplicates_removed) items.push(`${p.duplicates_removed} duplicate rows removed.`);
    if (p.missing_filled) items.push(`${p.missing_filled} missing values replaced by the column median.`);
    if (p.log_transformed && p.log_transformed.length) items.push(`log(1 + x) applied to skewed columns: ${p.log_transformed.join(', ')}.`);
    if (p.constant_dropped) items.push(`Constant columns dropped: ${p.constant_dropped.join(', ')}.`);
    items.push(({ standard: 'Features standardised to mean 0 and spread 1.', minmax: 'Features scaled to the 0 to 1 range.', none: 'Features used unscaled, so the largest-valued columns dominate the distances.' })[$('x-scale').value]);
    items.push(`Best of 10 random starts (seed ${$('x-seed').value}) kept. Silhouette is estimated on a random sample of up to 3,000 rows for speed.`);
    $('x-prep-card').hidden = false; $('x-prep').innerHTML = items.map(i => `<li>${esc(i)}</li>`).join('');
  }
  function drawExMap() {
    const r = X.last; if (!r) return; const pts = r.points, k = r.metrics.k, three = X.plot3 && pts.p[0].length >= 3 && r.explained.length >= 3;
    const traces = []; const vl = r.validation ? r.validation.labels : null;
    for (let j = 0; j < k; j++) {
      const ix = []; pts.c.forEach((c, i) => { if (c === j) ix.push(i); });
      const t = { x: ix.map(i => pts.p[i][0]), y: ix.map(i => pts.p[i][1]), name: 'cluster ' + j, mode: 'markers', text: ix.map(i => vl ? 'label: ' + vl[i] : ''), hoverinfo: vl ? 'text+name' : 'name' };
      if (three) { t.z = ix.map(i => pts.p[i][2]); t.type = 'scatter3d'; t.marker = { size: 2.5, color: palette[j % palette.length], opacity: 0.8 }; }
      else { t.type = 'scattergl'; t.marker = { size: 5, color: palette[j % palette.length], opacity: 0.6 }; }
      traces.push(t);
    }
    const cp = r.centroids_pca, ct = { x: cp.map(c => c[0]), y: cp.map(c => c[1]), mode: 'markers', name: 'centroids', hoverinfo: 'skip', marker: { symbol: three ? 'diamond' : 'x', size: three ? 5 : 12, color: '#111', line: { width: 2, color: '#fff' } } };
    if (three) { ct.z = cp.map(c => c[2]); ct.type = 'scatter3d'; } else ct.type = 'scatter'; traces.push(ct);
    const L = three ? lay({ scene: { xaxis: { title: 'PC1' }, yaxis: { title: 'PC2' }, zaxis: { title: 'PC3' } }, margin: { l: 0, r: 0, t: 0, b: 0 } }) : lay({ xaxis: { title: 'PC1', zeroline: false }, yaxis: { title: 'PC2', zeroline: false } });
    fresh('map-ex'); Plotly.react('map-ex', traces, L, PL);
  }
  function downloadCsv() {
    const r = X.last; if (!r || !r.csv) return; const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv' })); a.download = 'gridscope_clustered.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ================= REPLAY ================= */
  const P = { r: null, i: 0, timer: null };
  async function runReplay() {
    if (!X.token) await initExplorer();
    if (!X.token) return;
    await safe(async () => {
      const r = await api('/api/replay', { token: X.token, features: checked(), scale: $('x-scale').value, logskew: $('x-log').checked, k: +$('r-k').value, seed: +$('r-seed').value });
      P.r = r; P.i = 0; stopPlay(); $('player').hidden = false; $('p-range').max = r.frames.length - 1; $('p-range').value = 0;
      Plotly.react('plot-j', [{ x: r.frames.map((_, i) => i), y: r.frames.map(f => f.inertia), mode: 'lines+markers', line: { color: '#2a78d6' } }, { x: [0], y: [r.frames[0].inertia], mode: 'markers', marker: { size: 13, color: '#b8400f' } }], lay({ showlegend: false, xaxis: { title: 'iteration', dtick: 1 }, yaxis: { title: 'inertia' } }), PL);
      fresh('map-rp'); drawFrame(true);
    }, $('r-msg'), $('btn-replay'));
  }
  function drawFrame(first) {
    const r = P.r; if (!r) return; const f = r.frames[P.i], n = r.points.length;
    $('p-range').value = P.i; $('p-out').textContent = `${P.i} of ${r.frames.length - 1}`;
    $('p-label').textContent = `iteration ${P.i}${P.i === r.frames.length - 1 ? ' (converged)' : ''} · inertia ${f.inertia.toFixed(1)} · ${r.shown.toLocaleString()} of ${r.n.toLocaleString()} points`;
    const traces = [{ x: r.points.map(p => p[0]), y: r.points.map(p => p[1]), mode: 'markers', type: 'scattergl', hoverinfo: 'skip', marker: { size: 5, opacity: 0.55, color: f.labels.map(l => palette[l % palette.length]) }, name: 'points' },
      { x: f.centroids.map(c => c[0]), y: f.centroids.map(c => c[1]), mode: 'markers+text', type: 'scatter', text: f.centroids.map((_, j) => j), textposition: 'top center', hoverinfo: 'skip', marker: { symbol: 'x', size: 14, color: '#111', line: { width: 2, color: '#fff' } }, name: 'centroids' }];
    const lo = { xaxis: { title: 'PC1', zeroline: false }, yaxis: { title: 'PC2', zeroline: false }, showlegend: false, uirevision: 'k' };
    if (first) Plotly.newPlot('map-rp', traces, lay(lo), PL); else Plotly.react('map-rp', traces, lay(lo), PL);
    Plotly.restyle('plot-j', { x: [[P.i]], y: [[f.inertia]] }, [1]);
  }
  function stopPlay() { if (P.timer) { clearInterval(P.timer); P.timer = null; } $('p-play').textContent = 'Play'; }
  function togglePlay() {
    if (P.timer) return stopPlay(); if (!P.r) return;
    if (P.i >= P.r.frames.length - 1) P.i = 0; $('p-play').textContent = 'Pause';
    P.timer = setInterval(() => { if (P.i >= P.r.frames.length - 1) return stopPlay(); P.i++; drawFrame(); }, 700);
  }

  /* ================= wire up ================= */
  function setStatus(text, cls) { $('status-text').textContent = text; $('status-lamp').className = 'lamp ' + cls; }
  window.addEventListener('DOMContentLoaded', async () => {
    try {
      if (!window.Plotly) throw new Error('Plotly did not load.');
      META = E.route('/api/meta');
      const m = META.metrics; setStatus(`Model ready: K-Means, k = ${m.k}, held-out accuracy ${(m.test_cluster_accuracy * 100).toFixed(1)} %`, 'ok');
    } catch (e) { setStatus('Could not start: ' + e.message, 'err'); console.error(e); return; }
    $('feeder').innerHTML = META.feeders.map(f => `<option${f === 'Commercial' ? ' selected' : ''}>${f}</option>`).join('');
    noiseLabel(); extraLabel(); resetVals(); buildEventButtons(); buildSliders();
    $('s-noise').addEventListener('input', noiseLabel); $('s-extra').addEventListener('input', extraLabel);
    ['s-noise', 's-extra', 'feeder'].forEach(id => $(id).addEventListener('change', runGen));
    $('btn-random').addEventListener('click', randomise); $('btn-seed').addEventListener('click', () => { A.seed = 1 + Math.floor(Math.random() * 99999); runGen(); });
    seg('src-gen', 'src-up', x => { A.source = x === 'src-gen' ? 'gen' : 'up'; $('gen-panel').hidden = A.source !== 'gen'; $('up-panel').hidden = A.source === 'gen'; $('a-msg').textContent = ''; if (A.source === 'gen') runGen(); else if (A.res && A.res.windows.length > 1) showRecord(A.res); });
    $('up-ref').addEventListener('change', () => $('vnom-wrap').hidden = $('up-ref').value !== 'value');
    wireDrop('drop', 'file', f => readFile(f, t => setFile(f.name, t)));
    $('btn-analyze-file').addEventListener('click', analyzeFile);
    document.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => {
      const name = b.dataset.sample, t = window.GRIDSCOPE_SAMPLES && GRIDSCOPE_SAMPLES[name]; if (!t) return;
      setFile(name, t); $('up-fs').value = name.startsWith('demo') ? 6400 : ''; analyzeFile();
    }));
    seg('ds-built', 'ds-up', x => { X.sourceKind = x === 'ds-built' ? 'built' : 'up'; $('ds-upload').hidden = x === 'ds-built'; if (x === 'ds-built') loadBuiltin(); });
    wireDrop('ds-file', 'ds-file', f => {}); 
    $('ds-file').addEventListener('change', () => { const f = $('ds-file').files[0]; if (!f) return; readFile(f, async t => { $('ds-file-name').textContent = f.name; await safe(async () => { const r = await api('/api/upload', { text: t }); X.pretty = {}; setFrame(r, false); $('ds-summary').textContent = `${r.rows.toLocaleString()} rows, ${r.columns.length} columns. Choose the numeric features to cluster on.`; }, $('x-msg')); }); });
    $('f-model').addEventListener('click', () => setChecks(v => META.features.includes(v))); $('f-all').addEventListener('click', () => setChecks(() => true)); $('f-none').addEventListener('click', () => setChecks(() => false));
    $('x-auto').addEventListener('change', () => $('x-k').disabled = $('x-auto').checked);
    $('btn-run').addEventListener('click', runCluster); $('btn-dl').addEventListener('click', downloadCsv);
    seg('m2', 'm3', x => { X.plot3 = x === 'm3'; drawExMap(); });
    $('btn-replay').addEventListener('click', runReplay); $('p-play').addEventListener('click', togglePlay);
    $('p-next').addEventListener('click', () => { stopPlay(); if (P.r && P.i < P.r.frames.length - 1) { P.i++; drawFrame(); } });
    $('p-prev').addEventListener('click', () => { stopPlay(); if (P.r && P.i > 0) { P.i--; drawFrame(); } });
    $('p-range').addEventListener('input', () => { stopPlay(); P.i = +$('p-range').value; drawFrame(); });
    let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { drawScope(); drawSpectrum(); }, 120); });
    runGen();
  });
})();
