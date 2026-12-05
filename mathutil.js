/* Small maths toolbox: seeded random numbers, statistics, PCA, clustering scores. No libraries. */
(function (G) {
  'use strict';

  /* ---------- seeded random numbers (mulberry32) */
  function RNG(seed) {
    let s = ((Math.imul((seed | 0) + 1, 2654435761) ^ 0x9E3779B9) >>> 0) || 1;
    let spare = null;
    const next = () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    this.next = next;
    this.uniform = (a, b) => a + (b - a) * next();
    this.int = n => Math.floor(next() * n);
    this.normal = (mu = 0, sd = 1) => {
      if (spare !== null) { const v = spare; spare = null; return mu + sd * v; }
      let u = 0, v = 0;
      while (u === 0) u = next();
      v = next();
      const m = Math.sqrt(-2 * Math.log(u));
      spare = m * Math.sin(2 * Math.PI * v);
      return mu + sd * m * Math.cos(2 * Math.PI * v);
    };
    this.exp = () => { let u = 0; while (u === 0) u = next(); return -Math.log(u); };
    this.gamma = a => {                       // Marsaglia-Tsang, a >= 1
      const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
      for (;;) {
        let x, v;
        do { x = this.normal(); v = 1 + c * x; } while (v <= 0);
        v = v * v * v;
        const u = next();
        if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
      }
    };
    this.beta = (a, b) => { const x = this.gamma(a), y = this.gamma(b); return x / (x + y); };
    this.sample = (arr, k) => {               // k distinct items
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = this.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
      return a.slice(0, k);
    };
  }

  /* ---------- statistics */
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  function mean(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function stdPop(a) { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m); return Math.sqrt(s / a.length); }
  function median(a) {
    const b = Array.from(a).filter(isNum).sort((x, y) => x - y);
    if (!b.length) return NaN;
    const h = b.length >> 1;
    return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2;
  }
  function skewUnbiased(a) {                  // same definition as pandas .skew()
    const n = a.length; if (n < 3) return NaN;
    const m = mean(a); let m2 = 0, m3 = 0;
    for (let i = 0; i < n; i++) { const d = a[i] - m; m2 += d * d; m3 += d * d * d; }
    m2 /= n; m3 /= n;
    if (m2 < 1e-300) return 0;
    return (m3 / Math.pow(m2, 1.5)) * Math.sqrt(n * (n - 1)) / (n - 2);
  }
  function kurtosisPearson(a) {               // scipy.stats.kurtosis(fisher=False)
    const n = a.length, m = mean(a); let m2 = 0, m4 = 0;
    for (let i = 0; i < n; i++) { const d = a[i] - m, d2 = d * d; m2 += d2; m4 += d2 * d2; }
    m2 /= n; m4 /= n;
    return m4 / (m2 * m2);
  }

  /* ---------- PCA by Jacobi eigen-decomposition of the covariance matrix */
  function jacobiEigen(Ain, d) {
    const A = Ain.map(r => Float64Array.from(r));
    const V = Array.from({ length: d }, (_, i) => { const r = new Float64Array(d); r[i] = 1; return r; });
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0;
      for (let i = 0; i < d; i++) for (let j = i + 1; j < d; j++) off += A[i][j] * A[i][j];
      if (off < 1e-22) break;
      for (let p = 0; p < d - 1; p++) for (let q = p + 1; q < d; q++) {
        if (Math.abs(A[p][q]) < 1e-30) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < d; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
        for (let k = 0; k < d; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < d; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    const vals = Array.from({ length: d }, (_, i) => A[i][i]);
    return { vals, V };
  }

  function pcaFit(X, n, d, nComp) {
    const mu = new Float64Array(d);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) mu[j] += X[i * d + j];
    for (let j = 0; j < d; j++) mu[j] /= n;
    const cov = Array.from({ length: d }, () => new Float64Array(d));
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < d; a++) {
        const xa = X[i * d + a] - mu[a];
        for (let b = a; b < d; b++) cov[a][b] += xa * (X[i * d + b] - mu[b]);
      }
    }
    for (let a = 0; a < d; a++) for (let b = a; b < d; b++) { cov[a][b] /= (n - 1); cov[b][a] = cov[a][b]; }
    const { vals, V } = jacobiEigen(cov, d);
    const order = vals.map((v, i) => i).sort((i, j) => vals[j] - vals[i]);
    const total = vals.reduce((s, v) => s + Math.max(v, 0), 0) || 1;
    const nc = Math.min(nComp, d);
    const comps = [], ratio = [];
    for (let c = 0; c < nc; c++) {
      const idx = order[c];
      const vec = new Float64Array(d);
      for (let j = 0; j < d; j++) vec[j] = V[j][idx];
      let big = 0; for (let j = 0; j < d; j++) if (Math.abs(vec[j]) > Math.abs(vec[big])) big = j;
      if (vec[big] < 0) for (let j = 0; j < d; j++) vec[j] = -vec[j];     // fixed sign convention
      comps.push(vec); ratio.push(Math.max(vals[idx], 0) / total);
    }
    return { mean: mu, comps, ratio, nc, d };
  }
  function pcaTransform(p, X, n, d, padTo) {
    const out = new Float64Array(n * (padTo || p.nc));
    const w = padTo || p.nc;
    for (let i = 0; i < n; i++) for (let c = 0; c < p.nc; c++) {
      let s = 0; for (let j = 0; j < d; j++) s += (X[i * d + j] - p.mean[j]) * p.comps[c][j];
      out[i * w + c] = s;
    }
    return out;
  }

  /* ---------- clustering scores (X is a flat n x d array) */
  function dist(X, i, j, d) { let s = 0; for (let k = 0; k < d; k++) { const t = X[i * d + k] - X[j * d + k]; s += t * t; } return Math.sqrt(s); }

  function silhouette(X, labels, n, d, k, maxSample, rng) {
    let idx = Array.from({ length: n }, (_, i) => i);
    if (maxSample && n > maxSample) idx = rng.sample(idx, maxSample);
    const m = idx.length, cnt = new Array(k).fill(0);
    idx.forEach(i => cnt[labels[i]]++);
    if (cnt.filter(c => c > 0).length < 2) return 0;
    let total = 0;
    for (let a = 0; a < m; a++) {
      const i = idx[a], sums = new Float64Array(k);
      for (let b = 0; b < m; b++) { if (a === b) continue; sums[labels[idx[b]]] += dist(X, i, idx[b], d); }
      const own = labels[i];
      if (cnt[own] <= 1) continue;                        // silhouette of a lone point is 0
      const A = sums[own] / (cnt[own] - 1);
      let B = Infinity;
      for (let c = 0; c < k; c++) if (c !== own && cnt[c] > 0) B = Math.min(B, sums[c] / cnt[c]);
      const mx = Math.max(A, B);
      total += mx > 0 ? (B - A) / mx : 0;
    }
    return total / m;
  }

  function centroidsOf(X, labels, n, d, k) {
    const C = Array.from({ length: k }, () => new Float64Array(d)), cnt = new Array(k).fill(0);
    for (let i = 0; i < n; i++) { cnt[labels[i]]++; for (let j = 0; j < d; j++) C[labels[i]][j] += X[i * d + j]; }
    for (let c = 0; c < k; c++) if (cnt[c]) for (let j = 0; j < d; j++) C[c][j] /= cnt[c];
    return { C, cnt };
  }
  function daviesBouldin(X, labels, n, d, k) {
    const { C, cnt } = centroidsOf(X, labels, n, d, k);
    const S = new Float64Array(k);
    for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < d; j++) { const t = X[i * d + j] - C[labels[i]][j]; s += t * t; } S[labels[i]] += Math.sqrt(s); }
    for (let c = 0; c < k; c++) if (cnt[c]) S[c] /= cnt[c];
    let tot = 0, used = 0;
    for (let a = 0; a < k; a++) {
      if (!cnt[a]) continue;
      let worst = 0;
      for (let b = 0; b < k; b++) {
        if (a === b || !cnt[b]) continue;
        let dd = 0; for (let j = 0; j < d; j++) { const t = C[a][j] - C[b][j]; dd += t * t; }
        dd = Math.sqrt(dd);
        worst = Math.max(worst, dd > 0 ? (S[a] + S[b]) / dd : 0);
      }
      tot += worst; used++;
    }
    return used ? tot / used : 0;
  }
  function calinskiHarabasz(X, labels, n, d, k) {
    const { C, cnt } = centroidsOf(X, labels, n, d, k);
    const g = new Float64Array(d);
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) g[j] += X[i * d + j];
    for (let j = 0; j < d; j++) g[j] /= n;
    let bg = 0, wg = 0;
    for (let c = 0; c < k; c++) { let s = 0; for (let j = 0; j < d; j++) { const t = C[c][j] - g[j]; s += t * t; } bg += cnt[c] * s; }
    for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { const t = X[i * d + j] - C[labels[i]][j]; wg += t * t; }
    const kk = cnt.filter(c => c > 0).length;
    return wg === 0 ? 1 : bg * (n - kk) / (wg * (kk - 1));
  }

  /* ---------- label-agreement scores from a contingency table */
  function contingency(y, lab) {
    const rows = [...new Set(y)], cols = [...new Set(lab)].sort((a, b) => a - b);
    const ri = new Map(rows.map((r, i) => [r, i])), ci = new Map(cols.map((c, i) => [c, i]));
    const M = rows.map(() => new Array(cols.length).fill(0));
    for (let i = 0; i < y.length; i++) M[ri.get(y[i])][ci.get(lab[i])]++;
    return { rows, cols, M };
  }
  const comb2 = x => x * (x - 1) / 2;
  function agreement(y, lab) {
    const { rows, cols, M } = contingency(y, lab), n = y.length;
    const a = M.map(r => r.reduce((s, v) => s + v, 0));
    const b = cols.map((_, j) => M.reduce((s, r) => s + r[j], 0));
    const H = v => { let h = 0; v.forEach(c => { if (c > 0) h -= (c / n) * Math.log(c / n); }); return h; };
    const hC = H(a), hK = H(b);
    let mi = 0, hCgK = 0, hKgC = 0;
    M.forEach((r, i) => r.forEach((c, j) => {
      if (c > 0) { mi += (c / n) * Math.log((c / n) / ((a[i] / n) * (b[j] / n))); hCgK -= (c / n) * Math.log(c / b[j]); hKgC -= (c / n) * Math.log(c / a[i]); }
    }));
    const homog = hC === 0 ? 1 : 1 - hCgK / hC;
    const compl = hK === 0 ? 1 : 1 - hKgC / hK;
    const norm = (hC + hK) / 2;
    const nmi = (hC === 0 && hK === 0) ? 1 : (norm === 0 ? 0 : mi / norm);
    const idx = M.reduce((s, r) => s + r.reduce((t, c) => t + comb2(c), 0), 0);
    const sa = a.reduce((s, v) => s + comb2(v), 0), sb = b.reduce((s, v) => s + comb2(v), 0);
    const expct = sa * sb / comb2(n), mx = (sa + sb) / 2;
    const ari = (mx === expct) ? 1 : (idx - expct) / (mx - expct);
    const purity = cols.reduce((s, _, j) => s + Math.max(...M.map(r => r[j])), 0) / n;
    return { ARI: ari, NMI: nmi, homogeneity: homog, completeness: compl, purity, rows, cols, M };
  }

  G.M = { RNG, mean, stdPop, median, skewUnbiased, kurtosisPearson, pcaFit, pcaTransform, silhouette, daviesBouldin, calinskiHarabasz, agreement, isNum };
})(globalThis.GS = globalThis.GS || {});
