/* The "back end", now running inside the browser. Same job as the Flask app.py: it exposes the same calls
   (meta, analyze, builtin, upload, cluster, replay) so the page does not know the difference. */
(function (G) {
  'use strict';
  const D = G.DSP, M = G.M, S = G.Signals, K = G.KMeansScratch;
  const MODEL = globalThis.GRIDSCOPE_MODEL;
  const FEATURES = D.FEATURES, FS = D.FS, F0 = D.F0, N = D.N;
  const CANDIDATES = ['sag_depth', 'log_resid', 'log_swell', 'log_rms_std', 'event_cyc', 'log_thd', 'log_hf', 'log_hfk', 'log_kurt', 'log_mod', 'odd_low'];
  const MODEL_FEATURES = CANDIDATES.slice();
  const PRETTY = {
    sag_depth: 'Sag depth (pu)', log_resid: 'log10 residual voltage', log_swell: 'log10 swell rise', log_rms_std: 'log10 RMS spread',
    event_cyc: 'Cycles off-nominal', log_thd: 'log10 THD', log_hf: 'log10 HF energy', log_hfk: 'log10 HF kurtosis',
    log_kurt: 'log10 kurtosis', log_mod: 'log10 AM depth', odd_low: 'Low-order harmonic share (%)'
  };
  const COLORS = { Normal: '#6f7782', Sag: '#2a78d6', Swell: '#eb6834', Interruption: '#1baf7a', Harmonics: '#eda100', Transient: '#e87ba4', Flicker: '#008300', Notch: '#6250d6' };

  class UserError extends Error {}
  const bad = msg => { throw new UserError(msg); };
  const rd = (v, d) => (typeof v === 'number' && Number.isFinite(v)) ? Math.round(v * 10 ** d) / 10 ** d : null;
  const rdArr = (a, d) => Array.from(a, v => rd(v, d));
  const log10 = Math.log10, fin = Number.isFinite;

  /* ================= model: raw measurements -> engineered -> scaled -> nearest centroid */
  function engineerRow(f) {
    const pos = v => Math.max(v, 0);
    return [pos(1 - f.rms_min), log10(pos(f.rms_min) + 0.02), log10(pos(f.rms_max - 1) + 0.02), log10(f.rms_std + 1e-3), f.event_cyc,
      log10(Math.max(f.thd, 1e-3)), log10(f.hf_ratio + 1e-3), log10(Math.max(f.hf_kurt, 1e-3)), log10(Math.max(f.kurt, 1e-3)),
      log10(f.mod_depth + 0.1), f.odd_low];
  }
  function imputeVec(vec) { return vec.map((v, i) => fin(v) ? v : MODEL.imputer_median[i]); }
  function predictDetail(vec13) {
    const f = imputeVec(vec13), obj = {}; FEATURES.forEach((n, i) => obj[n] = f[i]);
    const e = engineerRow(obj), d = e.length;
    const z = e.map((v, j) => (v - MODEL.scaler_mean[j]) / MODEL.scaler_scale[j]);
    const dists = MODEL.centroids.map(c => { let s = 0; for (let j = 0; j < d; j++) { const t = z[j] - c[j]; s += t * t; } return Math.sqrt(s); });
    let lab = 0; dists.forEach((v, i) => { if (v < dists[lab]) lab = i; });
    const ratio = dists[lab] / MODEL.radius95[lab];
    const pca = MODEL.pca_components.map(cv => { let s = 0; for (let j = 0; j < d; j++) s += (z[j] - MODEL.pca_mean[j]) * cv[j]; return s; });
    return { lab, dists, ratio, pca };
  }

  /* ================= Analyzer */
  function analyzeWindow(x) {
    const f = Array.from(D.extract(x)), raw = {}; FEATURES.forEach((n, i) => raw[n] = f[i]);
    const p = predictDetail(f), j = p.lab, rs = D.rmsSeries(x);
    const rawR = {}; FEATURES.forEach(n => rawR[n] = rd(raw[n], 4));
    return {
      cluster: j, name: MODEL.names[j], purity: MODEL.purity[j], distance: p.dists[j], ratio: p.ratio, dists: rdArr(p.dists, 3), pca: rdArr(p.pca, 3),
      raw: rawR, rms_t: rdArr(rs.t, 5), rms: rdArr(rs.r, 4), spec: rdArr(D.harmonicSpectrum(x), 2),
      rms_ok: raw.rms_min >= 0.9 && raw.rms_max <= 1.1, thd_ok: raw.thd <= 8.0, samples: rdArr(x, 4)
    };
  }

  function generateSignal(b) {
    const kind = b.kind || 'Normal';
    if (!S.EVENTS.includes(kind)) bad(`Unknown event type '${kind}'.`);
    const rng = new M.RNG(parseInt(b.seed || 1, 10)), p = {};
    Object.entries(b.params || {}).forEach(([k, v]) => { if (v !== null && v !== undefined && fin(+v)) p[k] = +v; });
    if (b.noise !== null && b.noise !== undefined) p.noise = +b.noise;
    const w = S.generate(kind, rng, b.feeder || 'Commercial', p), extra = (+b.extra_thd || 0) / 100;
    if (extra > 0) {                                     // compound event: add harmonic distortion on top
      const wts = [0.7, 0.6, 0.4], nm = Math.sqrt(wts.reduce((s, v) => s + v * v, 0));
      [3, 5, 7].forEach((h, i) => { const a = wts[i] / nm, ph = rng.uniform(0, 2 * Math.PI); for (let t = 0; t < N; t++) w[t] += Math.SQRT2 * extra * a * Math.sin(2 * Math.PI * F0 * h * S.T[t] + ph); });
    }
    return w;
  }

  /* ---------- reading CSV text */
  function parseDelimited(text) {
    text = text.replace(/^﻿/, '');
    const lines = text.split(/\r\n|\n|\r/).filter(l => l.trim() !== '');
    if (!lines.length) return [];
    const sample = lines.slice(0, 20);
    let delim = null, bestScore = 0;
    for (const dl of [',', ';', '\t', '|']) {
      const counts = sample.map(l => l.split(dl).length - 1);
      if (counts[0] > 0 && counts.every(c => c === counts[0])) { if (counts[0] > bestScore) { bestScore = counts[0]; delim = dl; } }
    }
    if (!delim) for (const dl of [',', ';', '\t', '|']) { const c = sample.map(l => l.split(dl).length - 1); if (c[0] > 0 && !delim) delim = dl; }
    const split = line => {
      if (!delim) return /\s/.test(line.trim()) ? line.trim().split(/\s+/) : [line.trim()];
      const out = []; let cur = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true; else if (ch === delim) { out.push(cur); cur = ''; } else cur += ch;
      }
      out.push(cur); return out;
    };
    return lines.map(split);
  }
  const MISSING = new Set(['', 'nan', 'na', 'n/a', 'null', 'none', '-']);
  function toNum(s) { const t = String(s).trim(); if (MISSING.has(t.toLowerCase())) return NaN; const v = Number(t); return fin(v) || /^[+-]?inf/i.test(t) ? v : NaN; }
  const isNumericCell = s => { const t = String(s).trim(); return MISSING.has(t.toLowerCase()) || !Number.isNaN(Number(t)); };

  /* A table: names + columns. Numeric columns hold numbers (NaN = missing); others hold strings. */
  function makeTable(text, o) {
    const rows = parseDelimited(text);
    if (!rows.length) bad('The file is empty.');
    const first = rows[0], hasHeader = first.some(c => !isNumericCell(c) && String(c).trim() !== '');
    let names = hasHeader ? first.map(c => String(c).trim()) : first.map((_, i) => 'col' + (i + 1));
    const body = hasHeader ? rows.slice(1) : rows, width = names.length;
    const seen = {}; names = names.map((n, i) => { if (n === '') return '__drop' + i; seen[n] = (seen[n] || 0) + 1; return seen[n] > 1 ? n + '.' + (seen[n] - 1) : n; });
    const cols = {}, numeric = {}, order = [];
    names.forEach((nm, j) => {
      if (nm.startsWith('__drop')) return;
      const raw = body.map(r => (r[j] === undefined ? '' : r[j]));
      const isNum = raw.some(v => String(v).trim() !== '') && raw.every(isNumericCell);
      numeric[nm] = isNum; cols[nm] = isNum ? raw.map(toNum) : raw.map(v => String(v).trim()); order.push(nm);
    });
    return { names: order, cols, numeric, n: body.length, hasHeader };
  }
  const coerceCol = (T, name) => T.numeric[name] ? T.cols[name] : T.cols[name].map(toNum);

  function parseWaveformText(text, fsUser) {
    let T; try { T = makeTable(text); } catch (e) { bad('Could not read that file. Use a CSV or text file with one voltage per row (optionally a time column first).'); }
    const num = {}, names = [];
    T.names.forEach(nm => { const a = coerceCol(T, nm), ok = a.filter(fin).length / Math.max(a.length, 1); if (ok > 0.9) { num[nm] = a; names.push(nm); } });
    if (!names.length) bad('No numeric column found. The file needs a column of voltage samples.');
    let timeCol = null, voltCol = names[0];
    if (names.length >= 2) {
      const c0 = num[names[0]].filter(fin);
      let inc = c0.length > 3; for (let i = 1; i < c0.length && inc; i++) if (!(c0[i] - c0[i - 1] > 0)) inc = false;
      if (inc) { timeCol = names[0]; voltCol = names[1]; }
      else { const nmd = names.filter(c => /volt/i.test(c) || ['v', 'u', 'vrms'].includes(c.toLowerCase())); voltCol = nmd.length ? nmd[0] : names[0]; }
    }
    const x = Float64Array.from(num[voltCol].filter(fin));
    let fs = fsUser;
    if ((!fs || fs <= 0) && timeCol) {
      const t = num[timeCol].filter(fin), df = []; for (let i = 1; i < t.length; i++) df.push(t[i] - t[i - 1]);
      const dt = M.median(df); fs = dt > 0 ? 1 / dt : null;
    }
    return { x, fs, voltCol, timeCol };
  }

  function prepareRecord(x, fs, f0, ref, vnom) {
    const notes = []; let mu = 0; for (let i = 0; i < x.length; i++) mu += x[i]; mu /= x.length;
    x = x.map(v => v - mu);
    if (fs < 20 * f0) bad(`Sample rate ${fs.toFixed(0)} Hz is too low for a ${f0.toFixed(0)} Hz supply. Use at least ${(20 * f0).toFixed(0)} Hz (6400 Hz is best).`);
    if (fs < FS * f0 / F0 * 0.99) notes.push(`Sample rate ${fs.toFixed(0)} Hz is below the 6.4 kHz used in training, so transients above ${(fs / 2).toFixed(0)} Hz cannot be seen.`);
    const rate = 128 * f0, nNew = Math.floor(x.length / fs * rate + 1e-6);      // len(x) samples span len(x)/fs seconds
    if (nNew < N) bad(`Need at least 10 cycles (${(10 / f0 * 1000).toFixed(0)} ms, ${Math.ceil(10 / f0 * fs)} samples at ${fs.toFixed(0)} Hz). The file has ${x.length} samples.`);
    const xr = new Float64Array(nNew);
    for (let i = 0; i < nNew; i++) {
      const pos = i / rate * fs, j = Math.floor(pos);
      if (j >= x.length - 1) { const L = x.length - 1; xr[i] = x[L] + (x[L] - x[L - 1]) * (pos - L); }   // carry the last slope on, no flat tail
      else xr[i] = x[j] + (x[j + 1] - x[j]) * (pos - j);
    }
    const nc = Math.floor(nNew / 128), rmsC = [];
    for (let c = 0; c < nc; c++) { let s = 0; for (let i = 0; i < 128; i++) s += xr[c * 128 + i] ** 2; rmsC.push(Math.sqrt(s / 128)); }
    let nominal;
    if (ref === 'value') { if (!vnom || vnom <= 0) bad('Enter the nominal RMS voltage (for example 230).'); nominal = +vnom; }
    else {
      nominal = M.median(rmsC);
      if (xr.length < 3 * N && nominal >= 0.5 && nominal <= 1.5) {
        // a very short record can be mostly "event", so its median RMS is not the nominal voltage; values near 1 are per-unit already
        nominal = 1.0; notes.push('Short file with values near 1: treated as per-unit, reference voltage = 1.0.');
      } else notes.push(`Reference voltage taken from the record itself: ${nominal.toFixed(3)} (median one-cycle RMS).`);
    }
    if (nominal <= 1e-9) bad('The record is flat (RMS = 0), so there is nothing to analyse.');
    for (let i = 0; i < nNew; i++) xr[i] /= nominal;
    return { xr, notes };
  }

  function analyze(b) {
    if (b.mode === 'generate') return { windows: [analyzeWindow(generateSignal(b))], f0: F0, info: { source: 'generated' }, notes: [] };
    const text = b.text || '';
    if (!text.trim()) bad('The file is empty.');
    const f0 = +b.f0 || 50, pw = parseWaveformText(text, +b.fs || 0);
    const fs = pw.fs || FS * f0 / F0, { xr, notes } = prepareRecord(pw.x, fs, f0, b.ref || 'auto', +b.vnom || 0);
    let nwin = Math.floor(xr.length / N), cut = '';
    if (nwin > 150) { nwin = 150; cut = ' Only the first 150 windows (30 s at 50 Hz) were analysed.'; }
    const wins = [];
    for (let i = 0; i < nwin; i++) { const w = analyzeWindow(xr.slice(i * N, (i + 1) * N)); w.start_s = i * N / (128 * f0); wins.push(w); }
    notes.push(`${nwin} window(s) of 10 cycles analysed.${cut}`);
    return { windows: wins, f0, notes, info: { source: 'upload', fs, voltage_column: pw.voltCol, time_column: pw.timeCol, samples: pw.x.length } };
  }

  /* ================= Cluster explorer */
  const CACHE = new Map();
  function store(frame, label) {
    const tok = Math.random().toString(36).slice(2, 12);
    CACHE.set(tok, frame); while (CACHE.size > 8) CACHE.delete(CACHE.keys().next().value);
    return tok;
  }
  function inspect(frame, label) {
    const columns = frame.names.map(nm => {
      const a = frame.cols[nm], num = frame.numeric[nm];
      const vals = num ? a.filter(v => !Number.isNaN(v)) : a.filter(v => v !== ''), nu = new Set(vals).size;
      return { name: nm, numeric: num, nunique: nu, missing: a.length - vals.length, label_ok: nu <= 25 && nu >= 2 };
    });
    return { token: store(frame, label), label, rows: frame.n, columns, head: frame.names };
  }

  let BUILTIN = null;
  function builtinFrame() {
    if (BUILTIN) return BUILTIN;
    const T = makeTable(globalThis.GRIDSCOPE_DATASET_CSV), seen = new Set(), keep = [];
    for (let i = 0; i < T.n; i++) { const key = T.names.map(n => T.cols[n][i]).join('|'); if (!seen.has(key)) { seen.add(key); keep.push(i); } }
    const lim = { rms_max: 3.0, thd: 100.0, hf_ratio: 100.0 };
    const raw = {}; FEATURES.forEach((n, j) => { raw[n] = keep.map(i => { let v = T.cols[n][i]; if (lim[n] !== undefined && v > lim[n]) v = NaN; return fin(v) ? v : MODEL.imputer_median[j]; }); });
    const eng = CANDIDATES.map(() => []);
    keep.forEach((_, r) => { const o = {}; FEATURES.forEach(n => o[n] = raw[n][r]); engineerRow(o).forEach((v, j) => eng[j].push(v)); });
    const cols = {}, numeric = {}, names = [];
    CANDIDATES.forEach((n, j) => { cols[n] = eng[j]; numeric[n] = true; names.push(n); });
    FEATURES.filter(n => !CANDIDATES.includes(n)).forEach(n => { cols[n] = raw[n]; numeric[n] = true; names.push(n); });
    ['feeder_type', 'event_type'].forEach(n => { cols[n] = keep.map(i => T.cols[n][i]); numeric[n] = false; names.push(n); });
    BUILTIN = { names, cols, numeric, n: keep.length };
    return BUILTIN;
  }
  function builtin() {
    const r = inspect(builtinFrame(), 'event_type');
    r.default_features = MODEL_FEATURES;
    r.pretty = Object.assign({}, PRETTY, D.DESCRIPTIONS);
    return r;
  }
  function upload(b) {
    const text = b.text || '';
    let T; try { T = makeTable(text); } catch (e) { bad('Could not read that file as a table. Use a CSV with a header row.'); }
    if (T.n < 10 || T.names.length < 2) bad('The table needs at least 10 rows and 2 columns.');
    const r = inspect(T, null);
    r.default_features = r.columns.filter(c => c.numeric).map(c => c.name).slice(0, 12);
    return r;
  }

  function prepMatrix(frame, feats, scale, logskew) {
    const colsAll = feats.map(f => coerceCol(frame, f)), n = frame.n, info = { rows_in: n };
    const seen = new Set(), keep = [];
    for (let i = 0; i < n; i++) { const key = colsAll.map(c => c[i]).join('|'); if (!seen.has(key)) { seen.add(key); keep.push(i); } }
    info.duplicates_removed = n - keep.length;
    let cols = colsAll.map(c => keep.map(i => c[i]));
    info.missing_filled = cols.reduce((s, c) => s + c.filter(v => Number.isNaN(v)).length, 0);
    cols = cols.map(c => c.map(v => fin(v) ? v : NaN));
    let names = feats.slice();
    const med = cols.map(c => M.median(c));
    const alive = names.map((_, j) => fin(med[j]));
    names = names.filter((_, j) => alive[j]); cols = cols.filter((_, j) => alive[j]);
    cols = cols.map(c => { const m = M.median(c); return c.map(v => Number.isNaN(v) ? m : v); });
    const orig = cols.map(c => c.slice()), logged = [];
    if (logskew) cols.forEach((c, j) => { if (Math.min(...c) >= 0 && Math.abs(M.skewUnbiased(c)) > 1.0) { cols[j] = c.map(v => Math.log1p(v)); logged.push(names[j]); } });
    info.log_transformed = logged;
    const constant = [];
    const live = names.map((nm, j) => { let mn = Infinity, mx = -Infinity; cols[j].forEach(v => { mn = Math.min(mn, v); mx = Math.max(mx, v); }); if (mx === mn) { constant.push(nm); return false; } return true; });
    if (constant.length) info.constant_dropped = constant;
    names = names.filter((_, j) => live[j]); const cc = cols.filter((_, j) => live[j]), oo = orig.filter((_, j) => live[j]);
    if (!names.length) bad('No usable numeric features selected.');
    const nn = keep.length, d = names.length, A = new Float64Array(nn * d);
    cc.forEach((c, j) => {
      let mu = 0, sd = 1, mn = Infinity, mx = -Infinity;
      if (scale === 'standard') { mu = M.mean(c); sd = M.stdPop(c) || 1; }
      else if (scale === 'minmax') { c.forEach(v => { mn = Math.min(mn, v); mx = Math.max(mx, v); }); mu = mn; sd = (mx - mn) || 1; }
      for (let i = 0; i < nn; i++) A[i * d + j] = scale === 'none' ? c[i] : (c[i] - mu) / sd;
    });
    info.rows_used = nn;
    return { names, orig: oo, A, n: nn, d, keep, info };
  }
  function resolve(b) {
    const frame = CACHE.get(b.token);
    if (!frame) bad('The data was cleared from memory. Load it again.');
    const feats = (b.features || []).filter(f => frame.names.includes(f));
    if (feats.length < 2) bad('Select at least two numeric features.');
    const P = prepMatrix(frame, feats, b.scale || 'standard', !!b.logskew);
    return { frame, P };
  }
  function pcaCoords(A, n, d, nc) {
    const p = M.pcaFit(A, n, d, nc), P = M.pcaTransform(p, A, n, d, nc);
    return { p, P };
  }
  const sortedSample = (n, m, rng) => { const all = Array.from({ length: n }, (_, i) => i); return n <= m ? all : rng.sample(all, m).sort((a, b) => a - b); };
  const csvCell = v => { const s = (typeof v === 'number') ? (Number.isNaN(v) ? '' : String(v)) : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

  function cluster(b) {
    const { frame, P } = resolve(b), { A, n, d } = P;
    if (n < 10) bad('Too few rows after cleaning.');
    const seed = parseInt(b.seed || 0, 10), rng = new M.RNG(0);
    const sub = sortedSample(n, 4000, rng), kmax = Math.min(10, n - 1), curve = [];
    const Asub = n <= 8000 ? A : (() => { const o = new Float64Array(sub.length * d); sub.forEach((i, r) => o.set(A.subarray(i * d, i * d + d), r * d)); return o; })();
    const nsub = n <= 8000 ? n : sub.length;
    if (b.scan !== false || b.k === 'auto') {
      for (let k = 2; k <= kmax; k++) {
        const km = new K({ k, nInit: 3, seed }).fit(Asub, nsub, d);
        curve.push({ k, inertia: km.inertia, silhouette: M.silhouette(Asub, km.labels, nsub, d, k, 2000, new M.RNG(0)) });
      }
    }
    let k, auto = false;
    if (b.k === 'auto') { k = curve.reduce((a, c) => c.silhouette > a.silhouette ? c : a, curve[0]).k; auto = true; }
    else { k = parseInt(b.k || 4, 10); if (!(k >= 2 && k <= Math.min(20, n - 1))) bad(`k must be between 2 and ${Math.min(20, n - 1)}.`); }
    const km = new K({ k, nInit: 10, seed }).fit(A, n, d), lab = km.labels;
    const { p: pca, P: coords } = pcaCoords(A, n, d, 3);
    const metrics = { k, auto, inertia: km.inertia, iterations: km.nIter,
      silhouette: M.silhouette(A, lab, n, d, k, 3000, new M.RNG(0)), davies_bouldin: M.daviesBouldin(A, lab, n, d, k), calinski_harabasz: M.calinskiHarabasz(A, lab, n, d, k) };
    const sizes = new Array(k).fill(0); lab.forEach(l => sizes[l]++);
    const table = [];
    for (let j = 0; j < k; j++) {
      const centroid = {};
      P.names.forEach((nm, c) => { let s = 0; for (let i = 0; i < n; i++) if (lab[i] === j) s += P.orig[c][i]; centroid[nm] = sizes[j] ? s / sizes[j] : null; });
      table.push({ cluster: j, size: sizes[j], share: sizes[j] / n, centroid });
    }
    const idx = sortedSample(n, 6000, new M.RNG(0));
    const out = { info: P.info, metrics, curve, table, features: P.names, explained: rdArr(pca.ratio, 4) };
    if (b.label_col && frame.names.includes(b.label_col)) {
      const y = P.keep.map(i => String(frame.cols[b.label_col][i])), ag = M.agreement(y, Array.from(lab));
      out.validation = { column: b.label_col, ARI: ag.ARI, NMI: ag.NMI, homogeneity: ag.homogeneity, completeness: ag.completeness, purity: ag.purity,
        crosstab: { rows: ag.rows, cols: ag.cols, values: ag.M }, labels: idx.map(i => y[i]) };
    }
    out.points = { p: idx.map(i => [coords[i * 3], coords[i * 3 + 1], coords[i * 3 + 2]].map(v => rd(v, 3) || 0)), c: idx.map(i => lab[i]), idx: idx.map(i => P.keep[i]), sampled: n > 6000 };
    const cp = M.pcaTransform(pca, km.centroids, k, d, 3);
    out.centroids_pca = Array.from({ length: k }, (_, j) => [cp[j * 3], cp[j * 3 + 1], cp[j * 3 + 2]].map(v => rd(v, 3) || 0));
    if (n <= 50000) {
      const hdr = frame.names.concat(['cluster']).map(csvCell).join(',');
      out.csv = [hdr].concat(P.keep.map((r, i) => frame.names.map(nm => csvCell(frame.cols[nm][r])).concat([lab[i]]).join(','))).join('\n') + '\n';
    }
    return out;
  }

  function replay(b) {
    const { P } = resolve(b), { A, n, d } = P, k = parseInt(b.k || 4, 10);
    if (!(k >= 2 && k <= Math.min(20, n - 1))) bad(`k must be between 2 and ${Math.min(20, n - 1)}.`);
    const km = new K({ k, nInit: 1, seed: parseInt(b.seed || 0, 10) }).fit(A, n, d);
    const { p, P: co } = pcaCoords(A, n, d, 2), w = p.nc, idx = sortedSample(n, 1800, new M.RNG(0));
    const pt = idx.map(i => [rd(co[i * w], 3), w > 1 ? rd(co[i * w + 1], 3) : 0]);
    const frames = km.history.map(h => {
      const cp = M.pcaTransform(p, h.C, k, d, w);
      return { labels: idx.map(i => h.lab[i]), centroids: Array.from({ length: k }, (_, j) => [rd(cp[j * w], 3), w > 1 ? rd(cp[j * w + 1], 3) : 0]), inertia: h.inertia };
    });
    return { points: pt, frames, k, n, shown: idx.length, explained: rdArr(p.ratio, 3) };
  }

  function meta() {
    return {
      fs: FS, f0: F0, n: N, events: S.EVENTS, colors: COLORS, feeders: S.FEEDERS,
      clusters: MODEL.names.map((nm, j) => ({ id: j, name: nm, purity: MODEL.purity[j], size: MODEL.sizes[j], radius: MODEL.radius95[j] })),
      train: MODEL.train_map, centroids: MODEL.centroids.map(c => { const o = MODEL.pca_components.map(cv => { let s = 0; c.forEach((v, j) => s += (v - MODEL.pca_mean[j]) * cv[j]); return rd(s, 3); }); return o; }),
      explained: MODEL.pca_explained.map(v => rd(v, 3)),
      metrics: ['test_cluster_accuracy', 'ARI', 'NMI', 'n_train', 'n_test', 'k', 'repeat_mean_acc'].reduce((o, k) => (o[k] = MODEL.metrics[k], o), {}),
      features: MODEL_FEATURES
    };
  }

  function route(path, body) {
    switch (path) {
      case '/api/meta': return meta();
      case '/api/analyze': return analyze(body || {});
      case '/api/builtin': return builtin();
      case '/api/upload': return upload(body || {});
      case '/api/cluster': return cluster(body || {});
      case '/api/replay': return replay(body || {});
      default: throw new Error('Unknown call ' + path);
    }
  }
  G.Engine = { route, analyzeWindow, predictDetail, engineerRow, makeTable, UserError };
})(globalThis.GS = globalThis.GS || {});
