#!/usr/bin/env python3
"""Build-time only. Reference values for rh-plex (PLEX Data Clean Up).

Creates a SYNTHETIC work-queue export (no real data) and computes the expected cleaned table with pandas,
independently of the JavaScript. tests/test_plex.js compares the two.

  python tests/make_reference_plex.py [path/to/A&ALogProduction.xlsx]

The optional workbook refreshes the 68 log column names stored in reference_plex.json (needs openpyxl).
Outputs: tests/data_plex_export.csv, tests/reference_plex.json
"""
import csv, json, os, random, re, sys, datetime as dt
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
ASOF = dt.date(2026, 12, 19)
NOW = dt.datetime(2026, 12, 21, 9, 5, 7)
HEADER = ["Assigned To", "Brokered Flag", "Date of Claim", "Claim ID", "Claim Level Status", "Contentions", "Days Pending", "File Number", "Group Id",
          "Group Designation", "Prior Assignment", "Prior Employee", "Prior Station", "Self Auth Eligible", "Power of Attorney", "Flash Summary",
          "Veteran Flash", "Special Issues", "EP Code", "EP Claim Label", "New Mail", "Pending Scanning", "Pending Upload", "Priority", "Assigned Lane",
          "Suspense Date", "Suspense Reason", "Suspense Reason Comments", "Terminal Digit", "Team", "User ID", "Veteran Name", "Workflow Position", "ID",
          "Deferral Reason", "Deferral Avoidable", "Created By RO", "Created By User", "Caused By RO", "Caused By User", "Days Assigned to User",
          "Days Assigned to Team", "Days Assigned to RO", "Regional Office", "Special Mission", "Work Type", "Allocation Type", "Lifecycle Phase",
          "Ready to Assign", "VA Priority", "Ready to Recall", "Division", "Rating Locked By", ""]
WRAPPED = {"Date of Claim", "Claim ID", "Contentions", "Days Pending", "File Number", "Group Id", "Group Designation", "EP Code", "Suspense Date", "ID",
           "Deferral Avoidable", "Days Assigned to User", "Days Assigned to Team", "Days Assigned to RO", "Regional Office", "Special Mission", "Work Type",
           "Allocation Type", "Lifecycle Phase", "Ready to Assign", "VA Priority", "Ready to Recall", "Division"}
DEFAULT_COLUMNS = None  # filled from the existing JSON or the workbook


def base_row(i):
    return {"Assigned To": "ZZ%03d" % (i % 30), "Brokered Flag": "false", "Claim Level Status": "Pending", "File Number": str(800000000 + i),
            "Group Id": "", "Group Designation": "NOT_GROUPED", "Prior Assignment": "No", "Self Auth Eligible": "No", "Power of Attorney": "000 - TEST POA",
            "Flash Summary": "Has Flashes", "Veteran Flash": "VBMS, Document(s) exist in VBMS", "Special Issues": "", "EP Code": "040",
            "EP Claim Label": "TEST/LABEL", "New Mail": "false", "Pending Scanning": "false", "Pending Upload": "false", "Priority": "Normal",
            "Suspense Date": "12/30/2026", "Suspense Reason": "Pending Authorization", "Terminal Digit": "%02d" % (i % 100), "Team": "TEST %d" % (i % 5),
            "User ID": "zztestuser%02d" % (i % 20), "Veteran Name": "ZZTEST%d, DEMO%d" % (i, i), "ID": str(7000000000 + i), "Deferral Avoidable": "",
            "Days Assigned to User": "2", "Days Assigned to Team": "2", "Days Assigned to RO": "3", "Regional Office": "000 - Test Regional Office",
            "Special Mission": "", "Work Type": "NWQ Rating", "Allocation Type": "All Other Rating", "Lifecycle Phase": "Awaiting Award", "Ready to Assign": "Yes",
            "VA Priority": "No", "Ready to Recall": "No", "Division": "", "Contentions": "3"}


def make_rows():
    rnd = random.Random(20261221)
    rows = []

    def add(i, days=None, **kw):
        r = base_row(i)
        days = rnd.randint(1, 400) if days is None else days
        r["Claim ID"] = str(900000000 + i)
        r["Date of Claim"] = (ASOF - dt.timedelta(days=days)).strftime("%m/%d/%Y")
        r["Days Pending"] = str(days)
        r.update(kw)
        rows.append(r)

    # random bulk
    sis = ["", "", "", "Hardship", "Gulf War Claim", "Blue Water Navy - Herbicide", "blue water navy", "Amyotrophic Lateral Sclerosis (ALS)", "Attorney Fee Eligible"]
    flashes = ["VBMS, Document(s) exist in VBMS", "VBMS, Homeless", "VBMS, Formerly Homeless", "VBMS, Private Attorney - Fees Payable", "Toxic Exposure - Sec. 1119 Covered Veteran"]
    eps = ["020", "040", "041", "110", "010", "335", "600", "930", "310", "290"]
    for i in range(1, 221):
        add(i, **{"Special Issues": rnd.choice(sis), "Veteran Flash": rnd.choice(flashes), "EP Code": rnd.choice(eps),
            "Lifecycle Phase": rnd.choice(["Awaiting Award", "Awaiting Authorization"]), "Self Auth Eligible": rnd.choice(["Yes", "No", ""]),
            "Ready to Assign": rnd.choice(["Yes", "No"])})
    # edge cases (explicit)
    n = 1000
    edge = [
        dict(days=125), dict(days=124), dict(days=126), dict(days=0),
        {"EP Code": "335"}, {"Special Issues": "BLUE WATER NAVY"}, {"Special Issues": "Hardship; Blue Water Navy; other"},
        {"Special Issues": "amyotrophic lateral sclerosis"}, {"Veteran Flash": "VBMS, AMYOTROPHIC LATERAL SCLEROSIS"},
        {"Veteran Flash": "Homeless"}, {"Veteran Flash": "Formerly Homeless"}, {"Veteran Flash": "Formerly  Homeless, Homeless"},
        {"Veteran Flash": "VBMS, formerly homeless (2019)"}, {"Special Issues": "Homeless"},
        {"Lifecycle Phase": "Awaiting Authorization", "Special Issues": "Attorney Fee Eligible", "EP Code": "040"},
        {"Lifecycle Phase": "Awaiting Authorization", "Special Issues": "Attorney Fee Eligible", "EP Code": "110"},
        {"Lifecycle Phase": "Awaiting Authorization", "Veteran Flash": "Attorney Fee Eligible", "EP Code": "010"},
        {"Lifecycle Phase": "Awaiting Award", "Special Issues": "Attorney Fee Eligible", "EP Code": "040"},
        {"Lifecycle Phase": "Awaiting Authorization", "Veteran Flash": "Private Attorney - Fees Payable", "EP Code": "020"},
        {"Lifecycle Phase": "Awaiting Something Else"},
        {"Self Auth Eligible": "Yes"}, {"Self Auth Eligible": ""}, {"Terminal Digit": "05"},
        {"Special Issues": "=cmd|' /C calc'!A0"}, {"Veteran Flash": "-2+3 starts with a dash"}, {"Veteran Flash": "@mention"}, {"Special Issues": 'He said "hello", then left'},
        {"Veteran Flash": "line one\nline two"}, {"Veteran Name": "ZZTEST, TAB\tNAME"},
        {"Date of Claim": "13/45/2026"}, {"Date of Claim": ""}, {"Contentions": "n/a"}, {"EP Code": ""},
    ]
    for e in edge:
        d = e.pop("days", None)
        add(n, days=d, **e)
        n += 1
    # stale Days Pending (export column disagrees with the export date)
    add(n, days=50, **{"Days Pending": "57"}); n += 1
    # duplicate claim id: first copy has Team "DUP FIRST", the last copy must win
    add(n, days=10, **{"Team": "DUP FIRST"}); first = rows[-1]["Claim ID"]
    add(n + 1, days=11, **{"Team": "DUP LAST", "Claim ID": first}); n += 2
    # unusable claim ids
    add(n, **{"Claim ID": "N/A"}); add(n + 1, **{"Claim ID": ""}); n += 2
    return rows


def write_export(rows, path):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(HEADER)
        for r in rows:
            w.writerow([('="%s"' % r.get(h, "").replace('"', '""')) if h in WRAPPED else r.get(h, "") for h in HEADER])
        f.write(",".join([""] * (len(HEADER) - 1)) + "\n")   # a row of only commas (Excel leftovers)
        f.write("\n")                                         # and a blank line
        f.write("* 0 work items were removed due to policies\n")  # footer the real export ends with


# ---------------- independent expected values (pandas) ----------------
def unwrap(s):
    s = s.replace("\u00a0", " ").strip()
    m = re.fullmatch(r'="(.*)"', s, re.S)
    if m:
        s = m.group(1).replace('""', '"')
    return " ".join(s.split())


def expected(path, columns, exclusions):
    df = pd.read_csv(path, dtype=str, keep_default_na=False, encoding="utf-8-sig", skip_blank_lines=True)
    df = df.loc[:, [c for c in df.columns if not c.startswith("Unnamed")]]
    df = df.map(unwrap)
    df = df[(df != "").any(axis=1)].copy()
    df = df[df["Claim ID"].str.fullmatch(r"-?\d+")]
    df["Claim ID"] = df["Claim ID"].astype("int64")
    dups = int(df["Claim ID"].duplicated(keep="last").sum())
    df = df[~df["Claim ID"].duplicated(keep="last")].reset_index(drop=True)
    doc = pd.to_datetime(df["Date of Claim"], format="%m/%d/%Y", errors="coerce")
    dpend = pd.to_numeric(df["Days Pending"], errors="coerce")
    implied = (doc + pd.to_timedelta(dpend, unit="D")).dropna()
    vc = implied.value_counts()
    top = vc[vc == vc.max()].index.max()
    asof = pd.Timestamp(top)
    dm = (asof - doc).dt.days
    si, fl = df["Special Issues"], df["Veteran Flash"]
    ep = pd.to_numeric(df["EP Code"], errors="coerce")
    life = df["Lifecycle Phase"].str.lower()
    state = life.map({"awaiting award": "Award", "awaiting authorization": "PromAwaitAuth"}).fillna("")
    thr = life.map({"awaiting award": "pendingAward", "awaiting authorization": "pendingAuthorization"}).fillna("")
    has = lambda s, t: s.str.contains(t, case=False, regex=False)
    bwn = (ep == 335) | has(si, "blue water navy")
    als = has(si, "amyotrophic") | has(fl, "amyotrophic")
    homeless = has(fl.str.replace(r"(?i)formerly\s+homeless", " ", regex=True), "homeless")
    phr = ["Attorney Fee Eligible", "Private Attorney - Fees Payable"]
    hit = pd.Series(False, index=df.index)
    for p in phr:
        hit |= has(si, p) | has(fl, p)
    atty = (state == "PromAwaitAuth") & hit & ~ep.isin([110, 10])
    yn = lambda s: s.map({True: "Y", False: "N"})
    stamp, dstr, pl = NOW.strftime("%Y-%m-%d %H:%M:%S"), NOW.strftime("%Y-%m-%d"), NOW.strftime("%m/%d/%Y %H%M")
    excl = df["Claim ID"].astype(str).isin(exclusions.keys())

    def date(col):
        d = pd.to_datetime(df[col], format="%m/%d/%Y", errors="coerce")
        return [x.strftime("%Y-%m-%d") if pd.notna(x) else "" for x in d]

    ints = {"Contentions", "Days Assigned to RO", "Days Assigned to Team", "Days Assigned to User", "Days Pending", "EP Code", "Terminal Digit"}
    dates = {"Date of Claim": date("Date of Claim"), "Suspense Date": date("Suspense Date")}
    rename = {"VeteranName": "Veteran Name"}
    derived = {
        "PL_InOrOut": ["OUT" if e else "IN" for e in excl],
        "PL_AssignmentStatus": ["pending"] * len(df), "Month, Day, Year of PL_Date_Default": [dstr] * len(df), "PL_CurrentStatusTime": [stamp] * len(df),
        "PL_ReadyToAssign": ["Y" if v.lower() == "yes" else "N" for v in df["Ready to Assign"]], "PL_CurrentState": list(state),
        "PL_BWN": list(yn(bwn)), "PL_ALS": list(yn(als)), "PL_SelfAuth": ["Y" if v.lower() == "yes" else "N" for v in df["Self Auth Eligible"]],
        "PL_AttyFeeAuth": list(yn(atty)), "PL_Excluded": ["Y" if e else "N" for e in excl],
        "PL_ExcludedReason": [exclusions.get(str(i), "") for i in df["Claim ID"]], "PL_Throughput": list(thr), "PL_ReworkIndicated": ["N"] * len(df),
        "PL_ReworkCount": [0] * len(df), "PL_Sensitive": [0] * len(df),
        "PL_Backlog": ["" if pd.isna(v) else ("Y" if v >= 125 else "N") for v in dm],
        "PL_Homeless": list(yn(homeless)), "PL-Date": [pl] * len(df), "PL-Date (copy)": [pl] * len(df),
        "Days Pending Meas": ["" if pd.isna(v) else int(v) for v in dm],
    }
    recs = []
    for i in range(len(df)):
        r = {}
        for c in columns:
            if c in derived:
                r[c] = derived[c][i]
            elif c in dates:
                r[c] = dates[c][i]
            elif c == "Claim ID":
                r[c] = int(df.at[i, c])
            elif c in ints:
                r[c] = int(df.at[i, c]) if re.fullmatch(r"-?\d+", df.at[i, c]) else ""
            elif rename.get(c, c) in df.columns:
                r[c] = df.at[i, rename.get(c, c)]
            else:
                r[c] = ""
        recs.append(r)
    counts = {"backlog": int((pd.Series([v == "Y" for v in derived["PL_Backlog"]])).sum()), "bwn": int(bwn.sum()), "als": int(als.sum()),
              "homeless": int(homeless.sum()), "atty": int(atty.sum()), "selfAuth": int(sum(v == "Y" for v in derived["PL_SelfAuth"])), "excluded": int(excl.sum())}
    return recs, counts, asof.strftime("%Y-%m-%d"), dups


def tsv_cell(v):
    if v == "" or v is None:
        return ""
    if isinstance(v, int):
        return str(v)
    s = str(v)
    if re.match(r"[=+\-@]", s):
        s = "'" + s
    if "\t" in s or '"' in s or "\n" in s or "\r" in s:
        s = '"' + s.replace('"', '""') + '"'
    return s


def main():
    global DEFAULT_COLUMNS
    ref_path = os.path.join(HERE, "reference_plex.json")
    columns = None
    if len(sys.argv) > 1:
        import openpyxl
        wb = openpyxl.load_workbook(sys.argv[1], read_only=True)
        columns = [c.value for c in next(wb["A&ALogProd"].iter_rows(min_row=1, max_row=1))]
    elif os.path.exists(ref_path):
        columns = json.load(open(ref_path))["columns"]
    if not columns:
        sys.exit("First run needs the path to A&ALogProduction.xlsx to read the 68 log column names.")
    rows = make_rows()
    csv_path = os.path.join(HERE, "data_plex_export.csv")
    write_export(rows, csv_path)
    exclusions = {}
    recs0, _, _, _ = expected(csv_path, columns, {})
    ids = [r["Claim ID"] for r in recs0]
    exclusions = {str(ids[3]): "needs special handling", str(ids[40]): "overpayment, review"}
    recs, counts, asof, dups = expected(csv_path, columns, exclusions)
    tsv = "\n".join(["\t".join(tsv_cell(c) for c in columns)] + ["\t".join(tsv_cell(r[c]) for c in columns) for r in recs])
    # reconciliation fixture
    prior = ids[:60] + [900100001 + k for k in range(8)]
    gone = prior[60:]
    conf_lines = ["Claim ID,Status,Note", "%d,closed,done by SUP1" % gone[0], "%d,CAA,moved to auth" % gone[1], "%d,continued at authorization," % gone[2],
                  "%d,Deferred,waiting on vendor" % gone[3], "%d,returned,sent back" % gone[4], "%d,Waiting," % gone[7],
                  "%d,Closed,still in export (conflict)" % ids[5], "%d,Closed,not anywhere (unknown)" % 900200001]
    still = len([i for i in prior if i in set(ids)])
    exp = {"prior": len(set(prior)), "stillInQueue": still, "newClaims": len([i for i in ids if i not in set(prior)]), "missing": len(gone), "confirmed": 5,
           "unresolved": 3, "conflicts": 1, "unknown": 1, "byStatus": {"Closed": 1, "Continued at Auth": 2, "Deferred": 1, "Returned": 1},
           "reconciled": False, "missingIds": gone}
    out = {"meta": {"generator": "tests/make_reference_plex.py", "pandas": pd.__version__, "note": "Synthetic data only. asOf and now are fixed."},
           "columns": columns, "asOf": asof, "now": [2026, 12, 21, 9, 5, 7], "duplicatesDropped": dups, "exclusions": exclusions,
           "records": recs, "counts": counts, "tsv": tsv, "rowsIn": len(rows),
           "reconcile": {"priorText": "\n".join(str(i) for i in prior), "confText": "\n".join(conf_lines), "expected": exp}}
    with open(ref_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, separators=(",", ":"), ensure_ascii=False)
        f.write("\n")
    print("rows in export:", len(rows), "| kept:", len(recs), "| duplicates dropped:", dups, "| as-of:", asof, "| counts:", counts)


if __name__ == "__main__":
    main()
