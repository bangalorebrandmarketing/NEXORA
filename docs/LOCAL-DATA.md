# Big lead lists and local Ollama

NEXORA runs on Netlify, so one upload is capped at 5 MB / 5,000 rows. Bigger lists are prepared on your own
computer with pandas, then imported in ranked batches. The data never leaves your computer until you import it.

## 1. One-time setup (Windows, Mac or Linux)

1. Install Python 3.11+ (python.org, tick "Add to PATH" on Windows).
2. Install Ollama (ollama.com) and pull a model: `ollama pull llama3.1:8b`.
3. Get the toolkit: download `tools/local-data/` from the NEXORA repository.
4. In that folder: `pip install -r requirements.txt`

## 2. Prepare a list

```
python nexora_prep.py "MCA companies.csv" "expo leads.xlsx" --out ready
```

- Any size: CSV is read 200,000 rows at a time (`--read-chunk` to change), Excel sheet by sheet.
- Columns are detected by name (company, director/contact, mobile, email, state, city, address, PIN,
  paid-up / authorised capital, turnover). Force one with e.g. `--paid-up-col "PAIDUP_CAP"`.
- Phones become +91 numbers; bad emails are dropped; duplicates (same phone, else email, else company + place)
  are removed across all input files.
- Ranking (defaults, all adjustable):

| Priority | Who |
|---|---|
| 1 | Karnataka, capital ≥ ₹10 Cr |
| 2 | Karnataka ₹1–10 Cr, or outside Karnataka ≥ ₹100 Cr |
| 3 | Karnataka ₹10 L–1 Cr, or outside ₹10–100 Cr |
| 4 | Karnataka, smaller or unknown capital |
| 5 | Outside Karnataka, ₹1–10 Cr |
| 6 | Outside Karnataka, smaller or unknown capital |

  Karnataka = the state column says so; when the state is blank, a Karnataka city/district or a 56xxxx–59xxxx PIN.
  Thresholds: `--big-cr 10 --mid-cr 1 --small-lakh 10 --huge-cr 100`. Keep only the top tiers with `--max-priority 3`.
- Optional AI: `--ollama --ollama-limit 300` asks your local Ollama to suggest an industry for the top rows that
  have none. Each suggestion is tagged "industry suggested by AI". AI never qualifies, contacts or prices anything.

Output in `ready/`: `nexora-import-001.csv`, `-002.csv` … (best leads first, each ≤ 5,000 rows and < 5 MB) and `REPORT.md`.

## 3. Import

NEXORA → Leads → Import leads → choose the source → upload `nexora-import-001.csv` → check the mapping
(Priority maps itself) → Validate and preview → Confirm. Repeat with the next file. Leads arrive unqualified;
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
