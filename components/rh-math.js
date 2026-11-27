/*!
 * rh-math v1.0.0  (Report Hub)
 * Special functions and distributions needed by the statistics components. Pure JS, no dependencies.
 * Accuracy target: relative error < 1e-10 against SciPy (verified in tests; see docs/catalog.md).
 *
 * API (Math2 = RH.get("rh-math"))
 *   lgamma(x)  gammaP(a,x)  gammaQ(a,x)  ibeta(x,a,b)         special functions (x>0 etc.)
 *   erf(x) erfc(x) normCdf(z) normInv(p)                       standard normal
 *   tCdf(t,df) tSf(t,df) tInv(p,df)                            Student t (tInv is the quantile / ppf)
 *   chi2Cdf(x,df) fCdf(x,d1,d2) binomCdf(k,n,p)               other CDFs
 *
 * Usage:  RH.get("rh-math").tInv(0.975, 29)  // 2.045229642...
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-math requires rh-core");
  var EPS = 3e-16, FPMIN = 1e-300;

  var LG = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lgamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
    x -= 1; var a = LG[0], t = x + 7.5;
    for (var i = 1; i < 9; i++) a += LG[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }

  /* regularized incomplete gamma P(a,x) / Q(a,x) (series for x < a+1, continued fraction otherwise) */
  function gser(a, x) {
    var ap = a, sum = 1 / a, del = sum;
    for (var n = 0; n < 5000; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * EPS) break; }
    return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  function gcf(a, x) {
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i < 5000; i++) {
      var an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; var del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
    }
    return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
  }
  function gammaP(a, x) { if (x <= 0) return 0; return x < a + 1 ? gser(a, x) : 1 - gcf(a, x); }
  function gammaQ(a, x) { if (x <= 0) return 1; return x < a + 1 ? 1 - gser(a, x) : gcf(a, x); }

  function erf(x) { return x >= 0 ? gammaP(0.5, x * x) : -gammaP(0.5, x * x); }
  function erfc(x) { return x >= 0 ? gammaQ(0.5, x * x) : 1 + gammaP(0.5, x * x); }
  function normCdf(z) { return 0.5 * erfc(-z / Math.SQRT2); }
  function normInv(p) {
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity; if (p === 0.5) return 0;
    var q = p < 0.5 ? p : 1 - p, t = Math.sqrt(-2 * Math.log(q));
    var x = t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t); // upper-tail z for q (A&S 26.2.23)
    for (var i = 0; i < 6; i++) {                                                       // Halley refinement on the upper tail
      var f = 0.5 * erfc(x / Math.SQRT2) - q, pdf = Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
      x = x + f / (pdf - 0.5 * x * f);
      if (Math.abs(f) < 1e-17 * q) break;
    }
    return p < 0.5 ? -x : x;
  }

  /* regularized incomplete beta I_x(a,b) via Lentz continued fraction */
  function betacf(x, a, b) {
    var qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap, m, aa, del;
    if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; var h = d;
    for (m = 1; m <= 20000; m++) {
      var m2 = 2 * m;
      aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  /* log Gamma(a+b) - log Gamma(a) without cancellation for large a (Stirling difference; a >= 15) */
  function lgammaRatio(a, b) {
    if (a < 15) return lgamma(a + b) - lgamma(a);
    var z = a + b, s = function (u) { var u2 = u * u; return 1 / (12 * u) - 1 / (360 * u * u2) + 1 / (1260 * u2 * u2 * u) - 1 / (1680 * u2 * u2 * u2 * u); };
    return (a - 0.5) * Math.log1p(b / a) + b * Math.log(z) - b + s(z) - s(a);
  }
  /* x and y = 1-x are passed separately (with their logs) so callers can supply them without rounding loss */
  function ibeta2(x, y, a, b, lx, ly) {
    if (x <= 0) return 0; if (y <= 0) return 1;
    var bt = Math.exp((a >= b ? lgammaRatio(a, b) - lgamma(b) : lgammaRatio(b, a) - lgamma(a)) + a * lx + b * ly);
    return x < (a + 1) / (a + b + 2) ? bt * betacf(x, a, b) / a : 1 - bt * betacf(y, b, a) / b;
  }
  function ibeta(x, a, b) { return ibeta2(x, 1 - x, a, b, Math.log(x), Math.log1p(-x)); }

  function tSf(t, df) {                                                                // P(T > t)
    if (t === 0) return 0.5;
    var t2 = t * t, x = df / (df + t2), y = t2 / (df + t2);                              // y = 1-x computed without cancellation
    var p = 0.5 * ibeta2(x, y, df / 2, 0.5, -Math.log1p(t2 / df), Math.log(y)); return t > 0 ? p : 1 - p;
  }
  function tCdf(t, df) { return 1 - tSf(t, df); }
  function tInv(p, df) {
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity; if (p === 0.5) return 0;
    var q = p < 0.5 ? p : 1 - p, lo = 0, hi = 1;
    while (tSf(hi, df) > q) { lo = hi; hi *= 2; if (hi > 1e300) break; }
    for (var i = 0; i < 200; i++) { var mid = 0.5 * (lo + hi); if (tSf(mid, df) > q) lo = mid; else hi = mid; if (hi - lo <= 1e-15 * hi) break; }
    var x = 0.5 * (lo + hi); return p < 0.5 ? -x : x;
  }
  function chi2Cdf(x, df) { return gammaP(df / 2, x / 2); }
  function fCdf(x, d1, d2) { return x <= 0 ? 0 : ibeta(d1 * x / (d1 * x + d2), d1 / 2, d2 / 2); }
  function binomCdf(k, n, p) { if (k < 0) return 0; if (k >= n) return 1; return ibeta(1 - p, n - k, k + 1); }   // P(X <= k)

  RH.register({ name: "rh-math", version: "1.0.0", deps: ["rh-core"],
    api: { lgamma: lgamma, gammaP: gammaP, gammaQ: gammaQ, ibeta: ibeta, erf: erf, erfc: erfc, normCdf: normCdf, normInv: normInv,
           tCdf: tCdf, tSf: tSf, tInv: tInv, chi2Cdf: chi2Cdf, fCdf: fCdf, binomCdf: binomCdf } });
})(typeof window !== "undefined" ? window : globalThis);
