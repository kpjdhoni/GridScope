/* Signal processing: FFT for any length that is a product of small primes (1280 = 2^8 x 5),
   and the 13 measurements taken from every 10-cycle voltage window. */
(function (G) {
  'use strict';
  const FS = 6400, F0 = 50, N = 1280, HALF = 64, CYC = 128;
  const FEATURES = ['rms_mean', 'rms_min', 'rms_max', 'rms_std', 'event_cyc', 'thd', 'hf_ratio', 'hf_kurt', 'crest', 'kurt', 'mod_depth', 'mod_freq', 'odd_low'];
  const DESCRIPTIONS = {
    rms_mean: 'RMS over the whole window (pu)', rms_min: 'lowest half-cycle RMS (pu)', rms_max: 'highest half-cycle RMS (pu)',
    rms_std: 'spread of the half-cycle RMS values (pu)', event_cyc: 'cycles outside the 0.9-1.1 pu band',
    thd: 'total harmonic distortion, orders 2-40 (%)', hf_ratio: 'share of energy above 700 Hz (%)',
    hf_kurt: 'kurtosis of the >700 Hz residual (burst vs steady)', crest: 'peak / RMS', kurt: 'kurtosis of the waveform',
    mod_depth: 'amplitude-modulation depth, 5-30 Hz (%)', mod_freq: 'dominant modulation frequency (Hz)',
    odd_low: 'harmonic energy in orders 3-13 (% of total harmonics)'
  };

  const twCache = {};
  function tw(n0) {
    if (!twCache[n0]) {
      const c = new Float64Array(n0), s = new Float64Array(n0);
      for (let j = 0; j < n0; j++) { const a = 2 * Math.PI * j / n0; c[j] = Math.cos(a); s[j] = Math.sin(a); }
      twCache[n0] = { c, s };
    }
    return twCache[n0];
  }
  function fftRec(re, im, sign, n0, T) {
    const n = re.length;
    if (n === 1) return [Float64Array.of(re[0]), Float64Array.of(im[0])];
    let p = 2; while (n % p !== 0) p++;
    const m = n / p, stride = n0 / n, subs = new Array(p);
    for (let r = 0; r < p; r++) {
      const sr = new Float64Array(m), si = new Float64Array(m);
      for (let i = 0; i < m; i++) { sr[i] = re[i * p + r]; si[i] = im[i * p + r]; }
      subs[r] = fftRec(sr, si, sign, n0, T);
    }
    const oR = new Float64Array(n), oI = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const km = k % m; let aR = 0, aI = 0;
      for (let r = 0; r < p; r++) {
        const idx = (r * k * stride) % n0, c = T.c[idx], s = sign * T.s[idx];
        const a = subs[r][0][km], b = subs[r][1][km];
        aR += a * c - b * s; aI += a * s + b * c;
      }
      oR[k] = aR; oI[k] = aI;
    }
    return [oR, oI];
  }
  function fft(re, im, inverse) {
    const n = re.length, [a, b] = fftRec(re, im, inverse ? 1 : -1, n, tw(n));
    if (inverse) for (let i = 0; i < n; i++) { a[i] /= n; b[i] /= n; }
    return [a, b];
  }

  const HANN = new Float64Array(N);
  for (let i = 0; i < N; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));

  function halfCycleRms(x) {
    const out = [];
    for (let s = 0; s + CYC <= N; s += HALF) { let a = 0; for (let i = s; i < s + CYC; i++) a += x[i] * x[i]; out.push(Math.sqrt(a / CYC)); }
    return out;
  }
  function powerSpectrum(x) {                 // |X|^2/2 of rfft(x)/(N/2), bins 0..N/2, plus the full complex FFT
    const [Fr, Fi] = fft(Float64Array.from(x), new Float64Array(N), false);
    const m2 = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) { const a = Fr[k] / (N / 2), b = Fi[k] / (N / 2); m2[k] = (a * a + b * b) / 2; }
    return { m2, Fr, Fi };
  }
  const grp = (m2, h) => { const c = 10 * h; return m2[c - 1] + m2[c] + m2[c + 1]; };

  function extract(x) {
    if (x.length !== N) throw new Error('window must have ' + N + ' samples');
    const r = halfCycleRms(x);
    let rmin = Infinity, rmax = -Infinity, rs = 0;
    r.forEach(v => { rmin = Math.min(rmin, v); rmax = Math.max(rmax, v); rs += v; });
    const rmean = rs / r.length; let rv = 0; r.forEach(v => rv += (v - rmean) * (v - rmean));
    const rstd = Math.sqrt(rv / r.length);
    let sq = 0, peak = 0; for (let i = 0; i < N; i++) { sq += x[i] * x[i]; peak = Math.max(peak, Math.abs(x[i])); }
    const rmsMean = Math.sqrt(sq / N);
    const eventCyc = r.filter(v => v < 0.9 || v > 1.1).length * 0.5;

    const { m2, Fr, Fi } = powerSpectrum(x);
    const h1 = grp(m2, 1); let hs = 0, low = 0;
    for (let h = 2; h <= 40; h++) { const g = grp(m2, h); hs += g; if (h >= 3 && h <= 13) low += g; }
    const thd = Math.sqrt(hs / Math.max(h1, 1e-12)) * 100;
    const oddLow = low / Math.max(hs, 1e-12) * 100;
    let tot = 0, hfE = 0;
    for (let k = 0; k <= N / 2; k++) { tot += m2[k]; if (k * 5 >= 700) hfE += m2[k]; }
    const hfRatio = hfE / Math.max(tot, 1e-12) * 100;

    // high-pass residual (> 700 Hz): zero the low bins of the full spectrum and invert
    const Hr = Float64Array.from(Fr), Hi = Float64Array.from(Fi);
    for (let k = 0; k < N; k++) if (Math.min(k, N - k) * 5 < 700) { Hr[k] = 0; Hi[k] = 0; }
    const hp = fft(Hr, Hi, true)[0];
    const hfKurt = G.M.kurtosisPearson(hp);

    const crest = peak / Math.max(rmsMean, 1e-9), kurt = G.M.kurtosisPearson(x);

    // amplitude envelope (analytic signal) and its slow modulation
    const Ar = new Float64Array(N), Ai = new Float64Array(N);
    for (let k = 0; k < N; k++) { const g = k === 0 || k === N / 2 ? 1 : (k < N / 2 ? 2 : 0); Ar[k] = Fr[k] * g; Ai[k] = Fi[k] * g; }
    const [er, ei] = fft(Ar, Ai, true), env = new Float64Array(N); let em = 0;
    for (let i = 0; i < N; i++) { env[i] = Math.hypot(er[i], ei[i]); em += env[i]; }
    em /= N;
    const y = new Float64Array(N); for (let i = 0; i < N; i++) y[i] = (env[i] - em) * HANN[i];
    let bestE = -1, bestK = 1;
    for (let k = 1; k <= 6; k++) {
      let a = 0, b = 0;
      for (let n = 0; n < N; n++) { const ang = 2 * Math.PI * ((k * n) % N) / N; a += y[n] * Math.cos(ang); b -= y[n] * Math.sin(ang); }
      const mag = Math.hypot(a, b) / (N / 4);
      if (mag > bestE) { bestE = mag; bestK = k; }
    }
    const modDepth = bestE / Math.max(em, 1e-9) * 100, modFreq = bestK * 5;
    return [rmsMean, rmin, rmax, rstd, eventCyc, thd, hfRatio, hfKurt, crest, kurt, modDepth, modFreq, oddLow];
  }

  function rmsSeries(x) {
    const r = halfCycleRms(x), t = r.map((_, i) => (i * HALF + CYC / 2) / FS);
    return { t, r };
  }
  function harmonicSpectrum(x, hmax = 25) {
    const { m2 } = powerSpectrum(x), g = [];
    for (let h = 1; h <= hmax; h++) g.push(Math.sqrt(grp(m2, h)));
    return g.map(v => v / Math.max(g[0], 1e-12) * 100);
  }

  G.DSP = { FS, F0, N, FEATURES, DESCRIPTIONS, fft, extract, rmsSeries, harmonicSpectrum };
})(globalThis.GS = globalThis.GS || {});
