# Big lead lists and local Ollama

**Easiest:** NEXORA → Leads → Import leads → "Big lists". Choose any number of CSV/.xlsx files, or a whole folder,
100 MB and more. Every Excel sheet is read, columns are found automatically, the list is ranked (below) and repeats
are removed in your browser, then it is imported in parts of 2,000 rows, best leads first.

Use the pandas toolkit below when a file is too big for the browser (very large Excel files especially), when you
have old .xls or Parquet files, or when you want Ollama to fill in missing industries. Its output imports the same way.

## 1. One-time setup (Windows, Mac or Linux)

1. Install Python 3.11+ (python.org, tick "Add to PATH" on Windows).
2. Install Ollama (ollama.com) and pull a model: `ollama pull llama3.1:8b`.
3. Get the toolkit: download `tools/local-data/` from the NEXORA repository.
4. In that folder: `pip install -r requirements.txt`

## 2. Prepare a list

```
python nexora_prep.py "MCA companies.csv" "expo leads.xlsx" "D:\\Lead lists" --out ready
```

- Files and folders (every subfolder). Any size: CSV is read 200,000 rows at a time (`--read-chunk`), Excel every sheet.
- Columns are detected by name (company, director/contact, mobile, email, state, city, address, PIN,
  paid-up / authorised capital, turnover). Force one with e.g. `--paid-up-col "PAIDUP_CAP"`.
- Phones become +91 numbers; bad emails are dropped; duplicates (same phone, else email, else company + place)
  are removed across all input files.
- Ranking (the same in the browser import and the toolkit):

| Priority | Who |
|---|---|
| 1 | Karnataka, capital ₹10 lakh or more |
| 2 | Karnataka, smaller or unknown capital |
| 3 | Other states, capital ₹10 lakh or more |
| 4 | Other states, smaller or unknown capital |

  Inside each priority the biggest capital comes first. Capital = paid-up, else authorised, else turnover/net worth.
  Karnataka = the state column says so; when the state is blank, a Karnataka city/district or a 56xxxx–59xxxx PIN.
  Change the line with `--min-lakh 10`. Keep only Karnataka with `--max-priority 2`.
- Optional AI: `--ollama --ollama-limit 300` asks your local Ollama to suggest an industry for the top rows that
  have none. Each suggestion is tagged "industry suggested by AI". AI never qualifies, contacts or prices anything.

Output in `ready/`: `nexora-import-001.csv`, `-002.csv` … (best leads first, each ≤ 5,000 rows and < 5 MB) and `REPORT.md`.

## 3. Import

NEXORA → Leads → Import leads → Big lists → choose the `ready` folder → Import all. Leads arrive unqualified;
qualification stays a person's decision.

## 4. Let the live site use your Ollama (optional)

NEXORA's AI helpers run on Netlify, which cannot see `localhost`. To use the Ollama on your computer:

1. Make a long random secret (32+ characters).
2. Start the gateway (it only allows NEXORA's two Ollama calls, and only with the secret):
   - Windows: `set NEXORA_OLLAMA_KEY=<secret>` then `python ollama_gateway.py`
   - Mac/Linux: `NEXORA_OLLAMA_KEY=<secret> python ollama_gateway.py`
3. Expose it over https with Cloudflare Tunnel (free): install `cloudflared`, then
   `cloudflared tunnel --url http://127.0.0.1:11435`. It prints an `https://….trycloudflare.com` address.
4. In Netlify → Environment variables: `OLLAMA_BASE_URL` = that address, `OLLAMA_MODEL` = `llama3.1:8b`,
   `OLLAMA_API_KEY` = the same secret (mark it secret). Redeploy.
5. NEXORA → Settings → AI → Test Ollama connection.

AI helpers work only while your computer, Ollama, the gateway and the tunnel are running. A quick tunnel's address
changes every time it restarts; for a fixed address, create a named Cloudflare tunnel on a domain BBM owns, or
run Ollama on an always-on server.
