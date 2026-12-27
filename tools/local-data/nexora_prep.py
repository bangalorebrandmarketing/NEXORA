#!/usr/bin/env python3
"""NEXORA lead data toolkit: runs on your own computer, so the data never leaves it.

Reads lead or company lists of any size (CSV, Excel, Parquet), cleans them with pandas, ranks them
(Karnataka and big-capital companies first), removes duplicates, and writes import-ready CSV files for
NEXORA's Import leads page (each at most 5,000 rows and under the 5 MB upload limit).

Optional: --ollama asks your local Ollama to suggest an industry for top-priority rows that have none.
AI suggestions are tagged as such; nothing is qualified, contacted or sent.

Usage:
    python nexora_prep.py companies.csv more.xlsx --out ready
    python nexora_prep.py big.csv --out ready --ollama --ollama-model llama3.1:8b --ollama-limit 300
Run with -h for every option.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

import pandas as pd

# ---------------------------------------------------------------- column detection
ALIASES = {
    "contact_name": ["contact name", "name", "full name", "contact", "contact person", "person", "director name", "owner name", "promoter"],
    "company_name": ["company", "company name", "business", "business name", "organisation", "organization", "firm", "brand", "entity", "company_name"],
    "phone": ["phone", "mobile", "mobile number", "phone number", "contact number", "whatsapp", "telephone", "tel", "number", "mobile no", "phone no"],
    "email": ["email", "e-mail", "email address", "email id", "mail", "email_id"],
    "website": ["website", "url", "site", "web", "domain"],
    "city": ["city", "town", "district", "location", "area"],
    "state": ["state", "registered state", "state name", "region", "province"],
    "address": ["address", "registered office address", "registered address", "full address", "office address"],
    "pincode": ["pincode", "pin code", "pin", "postal code", "zip", "zipcode"],
    "industry": ["industry", "sector", "category", "business activity", "activity", "principal business activity", "nic description"],
    "paid_up": ["paid up capital", "paidup capital", "paid-up capital", "paid_up_capital", "paidupcapital", "paid up capital (rs)", "paid up capital(inr)"],
    "authorised": ["authorised capital", "authorized capital", "authorised_capital", "authorized_capital", "authorised capital (rs)"],
    "size": ["capital", "turnover", "annual turnover", "revenue", "annual revenue", "net worth", "networth"],
}


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()


def detect_columns(columns: list[str], overrides: dict[str, str | None]) -> dict[str, str | None]:
    by_norm = {norm(c): c for c in columns}
    found: dict[str, str | None] = {}
    for key, names in ALIASES.items():
        if overrides.get(key):
            found[key] = overrides[key]
            continue
        hit = next((by_norm[norm(n)] for n in names if norm(n) in by_norm), None)
        if hit is None:  # looser: header contains the alias
            hit = next((c for c in columns for n in names if len(n) > 4 and norm(n) in norm(c)), None)
        found[key] = hit
    return found


# ---------------------------------------------------------------- values
KARNATAKA_PLACES = [
    "karnataka", "bengaluru", "bangalore", "mysuru", "mysore", "mangaluru", "mangalore", "hubballi", "hubli", "dharwad",
    "belagavi", "belgaum", "kalaburagi", "gulbarga", "davanagere", "davangere", "ballari", "bellary", "shivamogga", "shimoga",
    "tumakuru", "tumkur", "udupi", "hassan", "mandya", "bidar", "vijayapura", "bijapur", "raichur", "chitradurga", "kolar",
    "chikkamagaluru", "chikmagalur", "kodagu", "madikeri", "chamarajanagar", "ramanagara", "bagalkot", "gadag", "haveri",
    "koppal", "yadgir", "karwar", "uttara kannada", "dakshina kannada", "chikkaballapur", "whitefield", "electronic city",
]
KA_RE = re.compile(r"\b(" + "|".join(re.escape(p) for p in KARNATAKA_PLACES) + r")\b", re.I)
KA_PIN_RE = re.compile(r"\b(5[6-9]\d{4})\b")  # Karnataka PIN codes run 560001-591xxx
STATE_KA_RE = re.compile(r"^\s*(karnataka|ka|kar)\s*$", re.I)

CRORE, LAKH = 10_000_000, 100_000


def parse_money(series: pd.Series) -> pd.Series:
    """'₹12.5 Cr', 'Rs 50 lakh', '1,00,00,000', '2.5e7' -> rupees (float). Unparseable -> NaN."""
    s = series.fillna("").astype(str).str.lower().str.replace(",", "", regex=False)
    mult = pd.Series(1.0, index=s.index)
    mult[s.str.contains(r"\b(cr|crore|crores)\b", regex=True)] = CRORE
    mult[s.str.contains(r"\b(l|lac|lakh|lakhs|lacs)\b", regex=True)] = LAKH
    num = pd.to_numeric(s.str.extract(r"(\d+(?:\.\d+)?(?:e\d+)?)", expand=False), errors="coerce")
    return num * mult


def normalise_phone(series: pd.Series) -> pd.Series:
    digits = series.fillna("").astype(str).str.replace(r"\D", "", regex=True)
    digits = digits.str.replace(r"^(0091|91|0)(?=[6-9]\d{9}$)", "", regex=True)
    ok = digits.str.fullmatch(r"[6-9]\d{9}")
    out = pd.Series("", index=series.index)
    out[ok] = "+91" + digits[ok]
    keep_raw = ~ok & (digits.str.len() >= 8)  # keep other numbers as written; NEXORA flags them for correction
    out[keep_raw] = series[keep_raw].astype(str).str.strip()
    return out


def fmt_rupees(v: float) -> str:
    if pd.isna(v):
        return ""
    if v >= CRORE:
        return f"capital {v / CRORE:,.1f} Cr"
    return f"capital {v / LAKH:,.1f} L"


# ---------------------------------------------------------------- ranking
def rank(is_ka: pd.Series, capital: pd.Series, t: argparse.Namespace) -> pd.Series:
    """Priority 1 to 4, the same rules as NEXORA's own bulk import (src/lib/import/rank.ts):
    1 Karnataka with capital >= the line (10 lakh), 2 Karnataka below it or unknown,
    3 other states >= the line, 4 other states below it or unknown. Bigger capital first inside each."""
    big = capital.fillna(-1) >= t.min_lakh * LAKH
    p = pd.Series(4, index=capital.index, dtype="int64")
    p[~is_ka & big] = 3
    p[is_ka] = 2
    p[is_ka & big] = 1
    return p


# ---------------------------------------------------------------- reading
def read_any(path: Path, chunk_rows: int):
    suffix = path.suffix.lower()
    if suffix in (".csv", ".txt", ".tsv"):
        sep = "\t" if suffix == ".tsv" else None
        for enc in ("utf-8-sig", "cp1252"):
            try:
                yield from pd.read_csv(path, dtype=str, chunksize=chunk_rows, sep=sep, engine="python" if sep is None else "c",
                                       encoding=enc, on_bad_lines="warn")
                return
            except UnicodeDecodeError:
                continue
    elif suffix in (".xlsx", ".xlsm", ".xls"):
        sheets = pd.read_excel(path, dtype=str, sheet_name=None)
        for name, df in sheets.items():
            df.attrs["sheet"] = name
            for i in range(0, len(df), chunk_rows):
                part = df.iloc[i:i + chunk_rows]
                part.attrs["sheet"] = name
                yield part
    elif suffix == ".parquet":
        df = pd.read_parquet(path).astype(str)
        for i in range(0, len(df), chunk_rows):
            yield df.iloc[i:i + chunk_rows]
    else:
        raise SystemExit(f"Unsupported file type: {path}")


# ---------------------------------------------------------------- ollama (optional, local only)
def ollama_industry(base: str, model: str, rows: pd.DataFrame, timeout: float) -> dict[int, str]:
    schema = {"type": "object", "properties": {"industry": {"type": "string"}}, "required": ["industry"]}
    out: dict[int, str] = {}
    for idx, r in rows.iterrows():
        prompt = (
            "Give the most likely industry for this Indian business in at most four words, for example "
            "'Real estate', 'Jewellery retail', 'IT services', 'Hospital', 'Manufacturing - textiles'. "
            "If you cannot tell, answer 'Unknown'.\n"
            f"Company: {r.get('company_name', '')}\nWebsite: {r.get('website', '')}\nAddress: {r.get('location', '')}"
        )
        body = json.dumps({"model": model, "stream": False, "format": schema, "options": {"temperature": 0},
                           "messages": [{"role": "user", "content": prompt}]}).encode()
        req = urllib.request.Request(base.rstrip("/") + "/api/chat", data=body, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                ans = json.loads(json.loads(res.read())["message"]["content"]).get("industry", "").strip()
        except Exception as e:  # keep going; one bad answer must not stop the run
            print(f"  ollama: row skipped ({e.__class__.__name__})", file=sys.stderr)
            continue
        if ans and ans.lower() != "unknown":
            out[idx] = ans[:80]
    return out


# ---------------------------------------------------------------- main
OUT_HEADERS = ["Contact name", "Company", "Phone", "Email", "Website", "Location", "Industry", "Source detail", "Tags", "Priority"]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+", type=Path, help="files or folders (CSV, TSV, XLSX, XLS, Parquet); folders are read with every subfolder")
    ap.add_argument("--out", type=Path, default=Path("nexora-ready"), help="output folder (default nexora-ready)")
    ap.add_argument("--home-state", default="Karnataka", help="kept for the report; Karnataka detection is built in")
    ap.add_argument("--min-lakh", type=float, default=10, help="capital line in lakh: at or above ranks first (default 10)")
    ap.add_argument("--rows-per-file", type=int, default=5000, help="NEXORA imports up to 5,000 rows per file")
    ap.add_argument("--read-chunk", type=int, default=200_000, help="rows read at a time (lower it on small machines)")
    ap.add_argument("--max-priority", type=int, default=4, help="leave out rows ranked below this (default 4 = keep all)")
    for k in ALIASES:
        ap.add_argument(f"--{k.replace('_', '-')}-col", dest=f"col_{k}", help=f"column to use for {k} if not detected")
    ap.add_argument("--ollama", action="store_true", help="suggest industries with your local Ollama")
    ap.add_argument("--ollama-url", default="http://localhost:11434")
    ap.add_argument("--ollama-model", default="llama3.1:8b")
    ap.add_argument("--ollama-limit", type=int, default=300, help="only the top N rows without an industry (it is slow)")
    ap.add_argument("--ollama-timeout", type=float, default=60)
    a = ap.parse_args()

    a.out.mkdir(parents=True, exist_ok=True)
    work = a.out / "_work"
    work.mkdir(exist_ok=True)
    for f in work.glob("p*.csv"):
        f.unlink()
    for f in a.out.glob("nexora-import-*.csv"):
        f.unlink()

    seen: set[str] = set()
    stats = {"read": 0, "no_contact": 0, "duplicates": 0, "kept": 0}
    by_priority = {p: 0 for p in range(1, 5)}
    overrides = {k: getattr(a, f"col_{k}") for k in ALIASES}
    t0 = time.time()

    exts = {".csv", ".tsv", ".txt", ".xlsx", ".xlsm", ".xls", ".parquet"}
    paths: list[Path] = []
    for item in a.inputs:
        if item.is_dir():
            paths += sorted(p for p in item.rglob("*") if p.is_file() and p.suffix.lower() in exts and not p.name.startswith((".", "~$")))
        else:
            paths.append(item)
    print(f"{len(paths)} file(s) to read")

    for path in paths:
        cols = None
        sheet = None
        for chunk in read_any(path, a.read_chunk):
            this_sheet = chunk.attrs.get("sheet")
            chunk = chunk.copy()
            if cols is None or this_sheet != sheet:  # every Excel sheet gets its own column detection
                sheet = this_sheet
                cols = detect_columns(list(chunk.columns), overrides)
                where = f"{path.name} / {sheet}" if sheet else path.name
                print(f"{where}: detected " + ", ".join(f"{k}={v!r}" for k, v in cols.items() if v))
            g = lambda k: chunk[cols[k]].fillna("").astype(str).str.strip() if cols.get(k) and cols[k] in chunk else pd.Series("", index=chunk.index)
            stats["read"] += len(chunk)
            df = pd.DataFrame(index=chunk.index)
            df["contact_name"] = g("contact_name")
            df["company_name"] = g("company_name")
            df["phone"] = normalise_phone(g("phone"))
            df["email"] = g("email").str.lower().where(g("email").str.contains(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", regex=True), "")
            df["website"] = g("website")
            city, state, addr, pin = g("city"), g("state"), g("address"), g("pincode")
            df["location"] = (city + ", " + state).str.strip(", ").where((city != "") | (state != ""), addr.str.slice(0, 190))
            df["industry"] = g("industry").str.slice(0, 120)
            place_text = city + " " + addr + " " + state
            # A filled-in state column wins; city, address and PIN code decide only when the state is blank.
            state_says_ka = state.str.match(STATE_KA_RE) | state.str.contains("karnataka", case=False)
            hints_ka = place_text.str.contains(KA_RE) | pin.str.match(r"^5[6-9]\d{4}$") | addr.str.contains(KA_PIN_RE)
            is_ka = state_says_ka | ((state == "") & hints_ka)
            capital = parse_money(g("paid_up"))
            capital = capital.fillna(parse_money(g("authorised"))).fillna(parse_money(g("size")))
            df["priority"] = rank(is_ka, capital, a)
            tags = pd.Series("", index=chunk.index)
            tags[is_ka] = "karnataka"
            cap_txt = capital.map(fmt_rupees)
            tags = (tags + "," + cap_txt).str.strip(",")
            df["tags"] = tags
            df["source_detail"] = f"{path.name} / {sheet}" if sheet else path.name

            has_contact = (df[["contact_name", "company_name", "phone", "email"]] != "").any(axis=1)
            stats["no_contact"] += int((~has_contact).sum())
            df = df[has_contact & (df["priority"] <= a.max_priority)]
            # Duplicates: same phone, else same email, else same company + location.
            key = df["phone"].where(df["phone"] != "", df["email"])
            key = key.where(key != "", (df["company_name"].str.lower() + "|" + df["location"].str.lower()))
            mask = []
            for k in key:
                if k in seen:
                    mask.append(False)
                else:
                    seen.add(k)
                    mask.append(True)
            dup = len(mask) - sum(mask)
            stats["duplicates"] += dup
            df = df[mask]
            df["_capital"] = capital.reindex(df.index)
            for p, part in df.groupby("priority"):
                f = work / f"p{p}.csv"
                part.to_csv(f, mode="a", header=not f.exists(), index=False)
                by_priority[int(p)] += len(part)
            stats["kept"] += len(df)
            print(f"  {stats['read']:,} rows read, {stats['kept']:,} kept ({time.time() - t0:.0f}s)")

    # Pass 2: highest priority first, bigger capital first within a priority, then split for import.
    file_no, rows_in_file, writer, fh = 0, 0, None, None
    ollama_left = a.ollama_limit if a.ollama else 0

    def new_file():
        nonlocal file_no, rows_in_file, writer, fh
        if fh:
            fh.close()
        file_no += 1
        rows_in_file = 0
        fh = open(a.out / f"nexora-import-{file_no:03d}.csv", "w", newline="", encoding="utf-8")
        writer = csv.writer(fh)
        writer.writerow(OUT_HEADERS)

    for p in range(1, 5):
        f = work / f"p{p}.csv"
        if not f.exists():
            continue
        part = pd.read_csv(f, dtype=str, keep_default_na=False)
        part["_capital"] = pd.to_numeric(part["_capital"], errors="coerce")
        part = part.sort_values("_capital", ascending=False, na_position="last")
        if ollama_left > 0:
            need = part[part["industry"] == ""].head(ollama_left)
            if len(need):
                print(f"Asking Ollama ({a.ollama_model}) for {len(need)} industries in priority {p}...")
                got = ollama_industry(a.ollama_url, a.ollama_model, need, a.ollama_timeout)
                for idx, ind in got.items():
                    part.at[idx, "industry"] = ind
                    part.at[idx, "tags"] = (part.at[idx, "tags"] + ",industry suggested by AI").strip(",")
                ollama_left -= len(need)
        for r in part.itertuples(index=False):
            if writer is None or rows_in_file >= a.rows_per_file or fh.tell() > 4_500_000:
                new_file()
            writer.writerow([r.contact_name, r.company_name, r.phone, r.email, r.website, r.location, r.industry,
                             r.source_detail, r.tags, r.priority])
            rows_in_file += 1
    if fh:
        fh.close()

    report = [
        "# NEXORA data prep report", "",
        f"Rows read: {stats['read']:,}",
        f"Left out, no name/company/phone/email: {stats['no_contact']:,}",
        f"Left out, duplicates: {stats['duplicates']:,}",
        f"Ready to import: {stats['kept']:,} in {file_no} file(s), highest priority first", "",
        "| Priority | Meaning | Rows |", "|---|---|---|",
        f"| 1 | Karnataka, capital {a.min_lakh:g} lakh or more | {by_priority[1]:,} |",
        f"| 2 | Karnataka, smaller or unknown capital | {by_priority[2]:,} |",
        f"| 3 | Other states, capital {a.min_lakh:g} lakh or more | {by_priority[3]:,} |",
        f"| 4 | Other states, smaller or unknown capital | {by_priority[4]:,} |", "",
        "Inside each priority the biggest capital comes first.", "",
        "Import nexora-import-001.csv first. In NEXORA: Leads > Import leads, pick the source, upload, check the mapping and preview, confirm.",
    ]
    (a.out / "REPORT.md").write_text("\n".join(report), encoding="utf-8")
    print("\n".join(report))


if __name__ == "__main__":
    main()
