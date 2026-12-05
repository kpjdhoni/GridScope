/* Physics-based voltage-window generator (per unit, nominal RMS = 1), 10 cycles of 50 Hz at 6.4 kHz.
   Event definitions follow IEEE Std 1159, plus commutation notching. */
(function (G) {
  'use strict';
  const { FS, F0, N } = G.DSP, SQ2 = Math.SQRT2, TWO_PI = 2 * Math.PI;
  const T = new Float64Array(N); for (let i = 0; i < N; i++) T[i] = i / FS;
  const EVENTS = ['Normal', 'Sag', 'Swell', 'Interruption', 'Harmonics', 'Transient', 'Flicker', 'Notch'];
  const FEEDERS = ['Residential', 'Commercial', 'Industrial'];
  const FEEDER = { Residential: [0.6, [0.003, 0.008]], Commercial: [1.0, [0.004, 0.010]], Industrial: [1.6, [0.006, 0.014]] };
  const clip = (v, a, b) => Math.min(b, Math.max(a, v));

  function stepWindow(rng, start, dur) {
    if (start === undefined) start = rng.uniform(0.2, 5.5) / F0;
    if (dur === undefined) dur = rng.uniform(2.0, 9.0) / F0;
    const s = start, e = start + dur, w = new Float64Array(N);
    for (let i = 0; i < N; i++) w[i] = clip(0.5 * (Math.tanh((T[i] - s) / 0.0005) - Math.tanh((T[i] - e) / 0.0005)), 0, 1);
    return w;
  }

  function generate(kind, rng, feeder, p) {
    p = p || {}; feeder = FEEDER[feeder] ? feeder : 'Commercial';
    const [hscale, [nlo, nhi]] = FEEDER[feeder];
    const amp = clip(rng.normal(1.0, 0.012), 0.96, 1.04), f = F0 + rng.normal(0, 0.08), ph = rng.uniform(0, TWO_PI);
    const v = new Float64Array(N);
    for (let i = 0; i < N; i++) v[i] = SQ2 * amp * Math.sin(TWO_PI * f * T[i] + ph);
    [[3, 0.010], [5, 0.012], [7, 0.007]].forEach(([h, a0]) => {
      const a = a0 * hscale * rng.uniform(0.2, 1.0), phh = rng.uniform(0, TWO_PI);
      for (let i = 0; i < N; i++) v[i] += SQ2 * amp * a * Math.sin(TWO_PI * f * h * T[i] + phh);
    });
    const sig = p.noise !== undefined ? p.noise : rng.uniform(nlo, nhi);
    const has = k => p[k] !== undefined;

    if (kind === 'Normal') {
      /* nothing added */
    } else if (kind === 'Sag' || kind === 'Swell' || kind === 'Interruption') {
      let m;
      if (kind === 'Sag') m = has('depth') ? p.depth : 1 - (0.15 + 0.73 * rng.beta(1.2, 2.4));
      else if (kind === 'Swell') m = has('depth') ? p.depth : 1.12 + 0.55 * rng.beta(1.2, 2.4);
      else m = has('depth') ? p.depth : rng.uniform(0.0, 0.06);
      const w = stepWindow(rng, p.start, p.dur);
      for (let i = 0; i < N; i++) v[i] *= 1 - w[i] * (1 - m);
    } else if (kind === 'Harmonics') {
      const thd = has('thd') ? p.thd : rng.uniform(0.07, 0.22);
      const k = 2 + rng.int(3), pick = rng.sample([3, 5, 7, 9, 11, 13], k);
      const ex = pick.map(() => rng.exp()), exs = ex.reduce((a, b) => a + b, 0);       // Dirichlet(1,..,1) weights
      pick.forEach((h, j) => {
        const a = thd * Math.sqrt(ex[j] / exs), phh = rng.uniform(0, TWO_PI);
        for (let i = 0; i < N; i++) v[i] += SQ2 * amp * a * Math.sin(TWO_PI * f * h * T[i] + phh);
      });
    } else if (kind === 'Transient') {
      const a = has('a_tr') ? p.a_tr : rng.uniform(0.40, 1.3), ft = has('f_tr') ? p.f_tr : rng.uniform(500, 2500);
      const tau = has('tau') ? p.tau : rng.uniform(0.0015, 0.004);
      let t0 = has('start') ? p.start : rng.uniform(0.02, 0.15);
      if (has('start') && t0 > 1) t0 /= F0;
      for (let i = 0; i < N; i++) if (T[i] >= t0) { const tt = T[i] - t0; v[i] += a * Math.exp(-tt / tau) * Math.sin(TWO_PI * ft * tt); }
    } else if (kind === 'Flicker') {
      const d = has('d_mod') ? p.d_mod : rng.uniform(0.04, 0.10), fm = has('f_mod') ? p.f_mod : rng.uniform(6, 22), phh = rng.uniform(0, TWO_PI);
      for (let i = 0; i < N; i++) v[i] *= 1 + d * Math.sin(TWO_PI * fm * T[i] + phh);
    } else if (kind === 'Notch') {
      const depth = has('notch_depth') ? p.notch_depth : rng.uniform(0.30, 0.80), width = has('notch_w') ? p.notch_w : rng.uniform(0.00015, 0.0005);
      const alpha = rng.uniform(0.15, 0.55) / (6 * F0), env = new Float64Array(N), sd = width / 2.355;
      for (let k = 0; ; k++) {
        const tc = alpha + k / (6 * F0);
        if (tc > T[N - 1] + 0.001) break;
        for (let i = 0; i < N; i++) env[i] += Math.exp(-0.5 * ((T[i] - tc) / sd) ** 2);
      }
      for (let i = 0; i < N; i++) v[i] *= 1 - depth * clip(env[i], 0, 1);
    } else throw new Error('Unknown event type ' + kind);

    for (let i = 0; i < N; i++) v[i] += rng.normal(0, sig);
    return v;
  }

  G.Signals = { T, EVENTS, FEEDERS, generate, stepWindow };
})(globalThis.GS = globalThis.GS || {});
