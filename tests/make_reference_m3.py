"""Build-time only: SciPy/NumPy/pandas reference values for rh-describe (and chart numerics)."""
import json, numpy as np, pandas as pd
from scipy import stats
df = pd.read_csv("data_m2.csv", parse_dates=["ts"])
R = {}
def f(x): return None if x is None or (isinstance(x, float) and np.isnan(x)) else float(x)
def median_ci(x, alpha):
    s = np.sort(x); n = len(s); l = 0
    for k in range(1, n + 1):
        if stats.binom.cdf(k - 1, n, .5) <= alpha / 2: l = k
        else: break
    if l < 1: return dict(lo=float(s[0]), hi=float(s[-1]), coverage=float(1 - 2 * stats.binom.cdf(0, n, .5)))
    return dict(lo=float(s[l - 1]), hi=float(s[n - l]), coverage=float(1 - 2 * stats.binom.cdf(l - 1, n, .5)))
def summ(x, level=.95):
    x = np.asarray(x, float); miss = int(np.isnan(x).sum()); x = x[~np.isnan(x)]; n = len(x)
    lo, hi = stats.t.interval(level, n - 1, loc=x.mean(), scale=stats.sem(x))
    q1, q3 = np.percentile(x, [25, 75]); iqr = q3 - q1
    return dict(n=n, missing=miss, mean=x.mean(), sd=x.std(ddof=1), se=stats.sem(x), ci=[lo, hi], median=np.median(x), medianCI=median_ci(x, 1 - level),
                skew=stats.skew(x, bias=False), kurtosis=stats.kurtosis(x, bias=False), outliers=int(((x < q1 - 1.5 * iqr) | (x > q3 + 1.5 * iqr)).sum()), q1=q1, q3=q3)
def clean(o):
    if isinstance(o, dict): return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)): return [clean(v) for v in o]
    if isinstance(o, (np.floating, float)): return f(o)
    if isinstance(o, np.integer): return int(o)
    return o
rng = np.random.default_rng(7)
R["summ_all_wait"] = clean(summ(df["wait"])); R["summ_all_volume"] = clean(summ(df["volume"]))
R["summ_group"] = {c: clean(summ(g["wait"])) for c, g in df.groupby("clinic")}
small = {"n5": rng.lognormal(1, .8, 5), "n12": rng.normal(10, 3, 12), "n29": rng.lognormal(0, 1, 29), "n31": rng.normal(0, 1, 31), "n200": rng.exponential(3, 200)}
small["n12"][3] = np.nan
R["small"] = {k: {"values": [None if np.isnan(v) else float(v) for v in x], "ref": clean(summ(x))} for k, x in small.items()}
R["summ_level90"] = clean(summ(df["wait"], .90))
# histograms
H = {}
sets = {"wait": df["wait"].dropna().values, "volume": df["volume"].values.astype(float), "ties": np.repeat(np.arange(8.), [50, 20, 5, 100, 3, 3, 40, 1]).astype(float), "const": np.full(9, 4.2), "n7": rng.normal(size=7)}
for name, a in sets.items():
    H[name] = {"values": [float(v) for v in a] if len(a) < 300 else None, "rules": {}}
    for rule in ["fd", "sturges", "scott", "sqrt", "rice", 10]:
        e = np.histogram_bin_edges(a, bins=rule); c, _ = np.histogram(a, bins=e)
        H[name]["rules"][str(rule)] = {"edges": [float(v) for v in e], "counts": [int(v) for v in c]}
R["hist"] = H
# correlation / regression (pairwise complete)
m = df[["wait", "volume"]].dropna(); x, y = m["volume"].values.astype(float), m["wait"].values
def corr(x, y, level=.95):
    pr = stats.pearsonr(x, y); ci = pr.confidence_interval(level); sp = stats.spearmanr(x, y); n = len(x); r = sp.statistic
    z = np.arctanh(r); se = np.sqrt((1 + r * r / 2) / (n - 3)); zc = stats.norm.ppf(1 - (1 - level) / 2)
    return dict(n=n, pearson=dict(r=pr.statistic, p=pr.pvalue, lo=ci.low, hi=ci.high), spearman=dict(r=r, p=sp.pvalue, lo=np.tanh(z - zc * se), hi=np.tanh(z + zc * se)))
R["corr_big"] = clean(corr(x, y)); R["corr_small"] = clean(corr(x[:12], y[:12]))
R["corr_in_small"] = {"x": [float(v) for v in x[:12]], "y": [float(v) for v in y[:12]]}
def lin(x, y, level=.95):
    r = stats.linregress(x, y); n = len(x); tc = stats.t.ppf(1 - (1 - level) / 2, n - 2); res = y - (r.intercept + r.slope * x); s = np.sqrt((res ** 2).sum() / (n - 2)); sxx = ((x - x.mean()) ** 2).sum()
    band = {str(x0): dict(fit=r.intercept + r.slope * x0, h=tc * s * np.sqrt(1 / n + (x0 - x.mean()) ** 2 / sxx)) for x0 in [20.0, 45.0, 79.0]}
    return dict(n=n, slope=r.slope, intercept=r.intercept, r=r.rvalue, p=r.pvalue, seSlope=r.stderr, seIntercept=r.intercept_stderr, ciSlope=[r.slope - tc * r.stderr, r.slope + tc * r.stderr],
                ciIntercept=[r.intercept - tc * r.intercept_stderr, r.intercept + tc * r.intercept_stderr], sigma=s, band=band)
R["lin_big"] = clean(lin(x, y)); R["lin_small"] = clean(lin(x[:12], y[:12]))
R["rank"] = {"values": [3., 1., 4., 1., 5., 9., 2., 6., 5., 3., 5.], "ranks": [float(v) for v in stats.rankdata([3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5])]}
# chart numerics: LTTB (reference implementation), nice ticks (Heckbert), 2-D binning
def lttb(xs, ys, thr):
    n = len(xs)
    if thr >= n or thr < 3: return list(range(n))
    out = [0]; every = (n - 2) / (thr - 2); a = 0
    for i in range(thr - 2):
        s = int(np.floor((i + 1) * every) + 1); e = min(int(np.floor((i + 2) * every) + 1), n)
        ax = np.mean(xs[s:e]); ay = np.mean(ys[s:e])
        rs = int(np.floor(i * every) + 1); re = int(np.floor((i + 1) * every) + 1)
        best = -1; bi = rs
        for j in range(rs, re):
            area = abs((xs[a] - ax) * (ys[j] - ys[a]) - (xs[a] - xs[j]) * (ay - ys[a])) * 0.5
            if area > best: best = area; bi = j
        out.append(bi); a = bi
    out.append(n - 1); return out
t = np.arange(3000.); v = np.sin(t / 40) * 5 + np.cos(t / 7) + (t % 97 == 0) * 6
R["lttb"] = {"x": t.tolist(), "y": [float(a) for a in v], "thr": 200, "idx": lttb(t, v, 200)}
a2x, a2y = df["volume"].values.astype(float), df["wait"].fillna(0).values
c2, xe, ye = np.histogram2d(a2x, a2y, bins=[12, 9], range=[[20, 80], [0, 90]])
R["bin2d"] = {"x": a2x.tolist(), "y": a2y.tolist(), "nx": 12, "ny": 9, "xr": [20, 80], "yr": [0, 90], "counts": c2.astype(int).tolist()}
json.dump(R, open("reference_m3.json", "w"))
print("keys", list(R))
