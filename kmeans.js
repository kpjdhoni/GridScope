/* K-Means from scratch: Lloyd's algorithm + k-means++ seeding + several restarts.
   X is a flat Float64Array (n rows x d columns). `history` keeps every iteration for the step-by-step view. */
(function (G) {
  'use strict';
  class KMeansScratch {
    constructor(o) {
      o = o || {};
      this.k = o.k || 8; this.nInit = o.nInit || 10; this.maxIter = o.maxIter || 300; this.tol = o.tol || 1e-6; this.seed = o.seed || 0;
      this.centroids = null; this.labels = null; this.inertia = null; this.nIter = 0; this.history = [];
    }
    static d2(X, i, C, j, d) { let s = 0; for (let t = 0; t < d; t++) { const a = X[i * d + t] - C[j * d + t]; s += a * a; } return s; }
    assign(X, n, d, C) {
      const lab = new Int32Array(n), mind = new Float64Array(n), k = this.k; let inertia = 0;
      for (let i = 0; i < n; i++) {
        let best = 0, bd = Infinity;
        for (let j = 0; j < k; j++) { const v = KMeansScratch.d2(X, i, C, j, d); if (v < bd) { bd = v; best = j; } }
        lab[i] = best; mind[i] = bd; inertia += bd;
      }
      return { lab, mind, inertia };
    }
    seedPP(X, n, d, rng) {
      const k = this.k, C = new Float64Array(k * d), md = new Float64Array(n).fill(Infinity);
      let first = rng.int(n);
      for (let t = 0; t < d; t++) C[t] = X[first * d + t];
      for (let c = 1; c <= k; c++) {
        let sum = 0;
        for (let i = 0; i < n; i++) { const v = KMeansScratch.d2(X, i, C, c - 1, d); if (v < md[i]) md[i] = v; sum += md[i]; }
        if (c === k) break;
        let pick = n - 1;
        if (sum > 0) { let r = rng.next() * sum, acc = 0; for (let i = 0; i < n; i++) { acc += md[i]; if (acc >= r) { pick = i; break; } } }
        else pick = rng.int(n);
        for (let t = 0; t < d; t++) C[c * d + t] = X[pick * d + t];
      }
      return C;
    }
    singleRun(X, n, d, rng) {
      const k = this.k; let C = this.seedPP(X, n, d, rng); const hist = []; let prev = Infinity;
      for (let it = 0; it < this.maxIter; it++) {
        const { lab, mind, inertia } = this.assign(X, n, d, C);
        hist.push({ C: Float64Array.from(C), lab: Int32Array.from(lab), inertia });
        const newC = new Float64Array(k * d), cnt = new Int32Array(k);
        for (let i = 0; i < n; i++) { cnt[lab[i]]++; for (let t = 0; t < d; t++) newC[lab[i] * d + t] += X[i * d + t]; }
        let far = 0; for (let i = 1; i < n; i++) if (mind[i] > mind[far]) far = i;
        for (let j = 0; j < k; j++) {
          if (cnt[j]) for (let t = 0; t < d; t++) newC[j * d + t] /= cnt[j];
          else for (let t = 0; t < d; t++) newC[j * d + t] = X[far * d + t];      // empty cluster: restart on the farthest point
        }
        let shift = 0; for (let j = 0; j < k; j++) { let s = 0; for (let t = 0; t < d; t++) { const a = newC[j * d + t] - C[j * d + t]; s += a * a; } shift = Math.max(shift, Math.sqrt(s)); }
        C = newC;
        if (shift < this.tol || Math.abs(prev - inertia) < this.tol * Math.max(inertia, 1)) break;
        prev = inertia;
      }
      const fin = this.assign(X, n, d, C);
      hist.push({ C: Float64Array.from(C), lab: Int32Array.from(fin.lab), inertia: fin.inertia });
      return { C, lab: fin.lab, inertia: fin.inertia, hist };
    }
    fit(X, n, d) {
      const rng = new G.M.RNG(this.seed); let best = null;
      for (let r = 0; r < this.nInit; r++) { const run = this.singleRun(X, n, d, rng); if (!best || run.inertia < best.inertia) best = run; }
      this.centroids = best.C; this.labels = best.lab; this.inertia = best.inertia; this.history = best.hist; this.nIter = best.hist.length - 1; this.d = d;
      return this;
    }
  }
  G.KMeansScratch = KMeansScratch;
})(globalThis.GS = globalThis.GS || {});
