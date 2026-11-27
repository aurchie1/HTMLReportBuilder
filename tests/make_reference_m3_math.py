"""Build-time: SciPy reference values for rh-math."""
import json, numpy as np
from scipy import special as sp, stats
R = {}
xs = [0.1, 0.5, 1.0, 2.5, 7.3, 30.0, 150.5]
R["lgamma"] = [[x, float(sp.gammaln(x))] for x in xs]
R["gammaP"] = [[a, x, float(sp.gammainc(a, x))] for a in [0.5, 1, 2.5, 10, 50] for x in [0.1, 1, 5, 20, 80]]
R["erf"] = [[x, float(sp.erf(x)), float(sp.erfc(x))] for x in [-3, -1, -0.2, 0, 0.3, 1.5, 4, 6]]
R["normCdf"] = [[z, float(stats.norm.cdf(z))] for z in [-8, -4, -1.96, -0.5, 0, 0.7, 2.3, 5]]
R["normInv"] = [[p, float(stats.norm.ppf(p))] for p in [1e-12, 1e-6, 0.001, 0.025, 0.1, 0.3, 0.5, 0.8, 0.975, 0.999, 1 - 1e-9]]
R["ibeta"] = [[x, a, b, float(sp.betainc(a, b, x))] for a, b in [(0.5, 0.5), (2, 5), (10, 0.5), (50, 50), (0.5, 1000)] for x in [0.01, 0.2, 0.5, 0.9]]
R["tCdf"] = [[t, d, float(stats.t.cdf(t, d))] for d in [1, 2, 5, 29, 100, 5000] for t in [-4, -1, 0.3, 2.1, 6]]
R["tInv"] = [[p, d, float(stats.t.ppf(p, d))] for d in [1, 2, 3, 5, 10, 29, 99, 1000, 100000] for p in [0.005, 0.025, 0.05, 0.5, 0.9, 0.975, 0.995]]
R["chi2Cdf"] = [[x, d, float(stats.chi2.cdf(x, d))] for d in [1, 3, 10, 60] for x in [0.5, 3, 12, 80]]
R["fCdf"] = [[x, a, b, float(stats.f.cdf(x, a, b))] for a, b in [(1, 10), (3, 20), (12, 99)] for x in [0.5, 1.5, 4]]
R["binomCdf"] = [[k, n, p, float(stats.binom.cdf(k, n, p))] for n, p in [(10, .5), (50, .5), (200, .3)] for k in [0, 3, 4, 20, 60, 100]]
json.dump(R, open("reference_m3_math.json", "w"))
print({k: len(v) for k, v in R.items()})
