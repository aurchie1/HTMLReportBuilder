"""Build-time only. Creates a deterministic dataset + pandas/SciPy reference results for rh-ingest/rh-frame/rh-profile."""
import json, numpy as np, pandas as pd
rng = np.random.default_rng(2026)
n = 2000
ts = pd.Timestamp("2024-01-01") + pd.to_timedelta(np.sort(rng.integers(0, 24*75, n)), unit="h")   # ~75 days, hourly stamps
clinic = rng.choice(["A", "B", "C"], n, p=[.5, .3, .2])
vol = rng.integers(20, 80, n)
wait = np.exp(2.4 + 0.012*vol + 0.15*(clinic == "B") + 0.30*(clinic == "C") + 0.45*rng.standard_normal(n))
wait[rng.random(n) < 0.03] = np.nan
band = np.where(vol < 40, "low", np.where(vol < 60, "mid", "high"))
flag = rng.random(n) < 0.3
zipc = [f"{z:05d}" for z in rng.choice([1234, 2345, 98101, 10001, 501, 7030], n)]
notes = []
for i in range(n):
    r = rng.random()
    notes.append(None if r < .2 else f'visit {i}, "special" case' if r < .3 else f"line1\nline2 #{i}" if r < .35 else f"routine {i}")
df = pd.DataFrame({"id": np.arange(1, n+1), "ts": ts, "clinic": clinic, "wait": wait, "volume": vol, "flag": flag, "band": band, "zip": zipc, "notes": notes})
df.to_csv("data_m2.csv", index=False, lineterminator="\n")
df.to_csv("data_m2_crlf.csv", index=False, lineterminator="\r\n")
df.to_csv("data_m2.tsv", index=False, sep="\t")
df.drop(columns=["notes"]).to_json("data_m2.json", orient="records", date_format="iso")
df.drop(columns=["notes"]).to_json("data_m2.ndjson", orient="records", lines=True, date_format="iso")
back = pd.read_csv("data_m2.csv", parse_dates=["ts"])   # what a user would get from pandas
def clean(x):
    if isinstance(x, (np.floating, float)): return None if np.isnan(x) else float(x)
    if isinstance(x, (np.integer,)): return int(x)
    if isinstance(x, (np.bool_,)): return bool(x)
    if isinstance(x, pd.Timestamp): return int(x.value // 10**6)
    return x
def recs(d):
    out = []
    for r in d.to_dict("records"):
        out.append({str(k): clean(v) for k, v in r.items()})
    return out
ref = {"n": n, "missing": {c: int(back[c].isna().sum()) for c in back.columns}}
ref["types"] = {"id": "int", "ts": "datetime", "clinic": "category", "wait": "float", "volume": "int", "flag": "bool", "band": "category", "zip": "category", "notes": "text"}
ref["nunique"] = {c: int(back[c].nunique()) for c in back.columns}
prof = {}
for c in ["id", "wait", "volume"]:
    s = back[c].dropna()
    q1, q3 = s.quantile(.25), s.quantile(.75); iqr = q3 - q1
    prof[c] = dict(n=int(s.size), mean=s.mean(), sd=s.std(), median=s.median(), q1=q1, q3=q3, min=s.min(), max=s.max(), skew=s.skew(), kurtosis=s.kurt(),
                   outliers=int(((s < q1 - 1.5*iqr) | (s > q3 + 1.5*iqr)).sum()))
ref["profile"] = {k: {a: clean(b) for a, b in v.items()} for k, v in prof.items()}
# groupby
g = back.groupby("clinic").agg(n=("wait", "count"), size=("wait", "size"), mean=("wait", "mean"), median=("wait", "median"), sd=("wait", "std"), mn=("wait", "min"), mx=("wait", "max"), total=("wait", "sum"), nuniq=("volume", "nunique")).reset_index()
ref["groupby1"] = recs(g)
g2 = back.groupby(["clinic", "flag"]).agg(size=("wait", "size"), mean=("wait", "mean")).reset_index()
ref["groupby2"] = recs(g2)
pv = back.pivot_table(index="clinic", columns="band", values="wait", aggfunc="mean").reset_index()
pv.columns = [str(c) for c in pv.columns]; ref["pivot"] = recs(pv)
# merge
L = pd.DataFrame({"k": ["a", "b", "b", "c", "d"], "v": [1, 2, 3, 4, 5], "dup": [10, 20, 30, 40, 50]})
R = pd.DataFrame({"k": ["b", "c", "c", "e"], "w": [100., 200., 250., 500.], "dup": [1, 2, 3, 4]})
ref["merge_in"] = {"L": recs(L), "R": recs(R)}
for how in ["inner", "left", "outer"]: ref["merge_" + how] = recs(L.merge(R, on="k", how=how))
# resample
t = back.set_index("ts")
for rule, kw in [("D", {}), ("W-MON", dict(closed="left", label="left")), ("MS", {})]:
    r = t.resample(rule, **kw)
    out = pd.DataFrame({"mean": r["wait"].mean(), "n": r["wait"].count(), "total": r["wait"].sum(), "mx": r["volume"].max()}).reset_index()
    ref["resample_" + {"D": "D", "W-MON": "W", "MS": "MS"}[rule]] = recs(out)
# rolling
w = back["wait"]
ref["rolling_mean7"] = [clean(x) for x in w.rolling(7).mean()][:400]
ref["rolling_std5_mp3"] = [clean(x) for x in w.rolling(5, min_periods=3).std()][:400]
ref["rolling_max4"] = [clean(x) for x in back["volume"].rolling(4).max()][:400]
# fillna / dropna / sort
ref["fill_mean"] = [clean(x) for x in w.fillna(w.mean())][:400]; ref["fill_median"] = [clean(x) for x in w.fillna(w.median())][:400]
ref["ffill"] = [clean(x) for x in w.ffill()][:400]; ref["bfill"] = [clean(x) for x in w.bfill()][:400]
ref["dropna_rows"] = int(back.dropna(subset=["wait", "notes"]).shape[0])
srt = back.sort_values(["clinic", "wait"], ascending=[True, False], kind="stable")
ref["sort_ids"] = [int(x) for x in srt["id"]][:300]
ref["notes_sample"] = {str(i): notes[i] for i in range(0, n, 97)}
json.dump(ref, open("reference_m2.json", "w"))
print("dataset rows", n, "| csv bytes", len(open("data_m2.csv").read()), "| refs:", len(ref))
