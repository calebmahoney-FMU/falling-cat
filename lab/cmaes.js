// CMA-ES (covariance matrix adaptation evolution strategy), following
// N. Hansen, "The CMA Evolution Strategy: A Tutorial" (2016). Minimises a
// function of n real variables using only its values; the caller evaluates
// each generation (here: in parallel on the worker pool).
var Lab = (globalThis.Lab = globalThis.Lab || {});

Lab.CMAES = class {
  constructor(mean, sigma, lambda) {
    const n = (this.n = mean.length);
    this.m = mean.slice();
    this.sigma = sigma;
    this.lambda = lambda || 4 + Math.floor(3 * Math.log(n));
    const mu = (this.mu = Math.floor(this.lambda / 2));
    let w = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1));
    const sw = w.reduce((a, b) => a + b, 0);
    this.w = w = w.map((x) => x / sw);
    const mueff = (this.mueff = 1 / w.reduce((a, b) => a + b * b, 0));
    this.cc = (4 + mueff / n) / (n + 4 + (2 * mueff) / n);
    this.cs = (mueff + 2) / (n + mueff + 5);
    this.c1 = 2 / ((n + 1.3) ** 2 + mueff);
    this.cmu = Math.min(1 - this.c1, (2 * (mueff - 2 + 1 / mueff)) / ((n + 2) ** 2 + mueff));
    this.damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + this.cs;
    this.chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
    this.pc = new Array(n).fill(0);
    this.ps = new Array(n).fill(0);
    this.C = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    this.B = this.C.map((r) => r.slice());
    this.D = new Array(n).fill(1);
    this.invsqrtC = this.C.map((r) => r.slice());
    this.gen = 0;
    this.eigenGen = 0;
    this.best = { f: Infinity, x: null };
  }

  static randn() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // Sample a generation: lambda candidate points.
  ask() {
    const { n, B, D, m, sigma } = this;
    this.pop = Array.from({ length: this.lambda }, () => {
      const z = Array.from({ length: n }, () => Lab.CMAES.randn());
      const y = new Array(n).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) y[i] += B[i][j] * D[j] * z[j];
      return { y, x: m.map((mi, i) => mi + sigma * y[i]) };
    });
    return this.pop.map((p) => p.x);
  }

  // Update the distribution from the fitness values of the last ask().
  tell(fitness) {
    const { n, mu, w, cc, cs, c1, cmu, damps, chiN } = this;
    const order = fitness.map((f, i) => [f, i]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
    if (fitness[order[0]] < this.best.f) this.best = { f: fitness[order[0]], x: this.pop[order[0]].x.slice() };
    const sel = order.slice(0, mu).map((i) => this.pop[i]);
    const yw = new Array(n).fill(0);
    sel.forEach((p, k) => p.y.forEach((yi, i) => (yw[i] += w[k] * yi)));
    this.m = this.m.map((mi, i) => mi + this.sigma * yw[i]);

    // Step-size path (uses C^-1/2 y_w).
    const cy = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cy[i] += this.invsqrtC[i][j] * yw[j];
    const a = Math.sqrt(cs * (2 - cs) * this.mueff);
    this.ps = this.ps.map((p, i) => (1 - cs) * p + a * cy[i]);
    const psn = Math.hypot(...this.ps);
    this.gen++;
    const hsig = psn / Math.sqrt(1 - (1 - cs) ** (2 * this.gen)) / chiN < 1.4 + 2 / (n + 1) ? 1 : 0;
    const b = Math.sqrt(cc * (2 - cc) * this.mueff);
    this.pc = this.pc.map((p, i) => (1 - cc) * p + hsig * b * yw[i]);

    // Covariance: rank-one + rank-mu update.
    const C = this.C;
    for (let i = 0; i < n; i++)
      for (let j = 0; j <= i; j++) {
        let rmu = 0;
        sel.forEach((p, k) => (rmu += w[k] * p.y[i] * p.y[j]));
        const v = (1 - c1 - cmu) * C[i][j] + c1 * (this.pc[i] * this.pc[j] + (1 - hsig) * cc * (2 - cc) * C[i][j]) + cmu * rmu;
        C[i][j] = C[j][i] = v;
      }
    this.sigma *= Math.exp((cs / damps) * (psn / chiN - 1));
    if (this.gen - this.eigenGen > this.lambda / (c1 + cmu) / n / 10) this.decompose();
  }

  // C = B D² Bᵀ via cyclic Jacobi rotations.
  decompose() {
    this.eigenGen = this.gen;
    const n = this.n, A = this.C.map((r) => r.slice());
    const V = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 50; sweep++) {
      let off = 0;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] ** 2;
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++)
        for (let q = p + 1; q < n; q++) {
          if (Math.abs(A[p][q]) < 1e-15) continue;
          const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
          const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
          const c = 1 / Math.sqrt(t * t + 1), s = t * c;
          for (let k = 0; k < n; k++) {
            const akp = A[k][p], akq = A[k][q];
            A[k][p] = c * akp - s * akq;
            A[k][q] = s * akp + c * akq;
          }
          for (let k = 0; k < n; k++) {
            const apk = A[p][k], aqk = A[q][k];
            A[p][k] = c * apk - s * aqk;
            A[q][k] = s * apk + c * aqk;
          }
          for (let k = 0; k < n; k++) {
            const vkp = V[k][p], vkq = V[k][q];
            V[k][p] = c * vkp - s * vkq;
            V[k][q] = s * vkp + c * vkq;
          }
        }
    }
    this.B = V;
    this.D = A.map((r, i) => Math.sqrt(Math.max(1e-20, r[i])));
    this.invsqrtC = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        let s = 0;
        for (let k = 0; k < n; k++) s += (V[i][k] * V[j][k]) / this.D[k];
        return s;
      })
    );
  }
};
