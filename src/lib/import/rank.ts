// Ranking for big lead lists, shared by the browser bulk import and its tests.
// BBM's order: Karnataka first, then other states. Inside each, companies with capital of
// 10 lakh or more come first, biggest capital first, then smaller or unknown capital.
// Pure functions, no I/O. The pandas toolkit (tools/local-data/nexora_prep.py) uses the same rules.

export const LAKH = 100_000;
export const CRORE = 10_000_000;
export const DEFAULT_MIN_CAPITAL = 10 * LAKH;

/** Columns the bulk import reads from any sheet, by header alias. */
export const SOURCE_ALIASES = {
  contact_name: ["contact name", "name", "full name", "contact", "contact person", "person", "director name", "owner name", "promoter"],
  company_name: ["company", "company name", "business", "business name", "organisation", "organization", "firm", "brand", "entity"],
  phone: ["phone", "mobile", "mobile number", "phone number", "contact number", "whatsapp", "telephone", "tel", "number", "mobile no", "phone no"],
  email: ["email", "e mail", "email address", "email id", "mail"],
  website: ["website", "url", "site", "web", "domain"],
  city: ["city", "town", "district", "location", "area"],
  state: ["state", "registered state", "state name", "region", "province"],
  address: ["address", "registered office address", "registered address", "full address", "office address"],
  pincode: ["pincode", "pin code", "pin", "postal code", "zip", "zipcode"],
  industry: ["industry", "sector", "category", "business activity", "activity", "principal business activity", "nic description"],
  requirement: ["requirement", "requirements", "need", "message", "enquiry", "inquiry", "notes"],
  paid_up: ["paid up capital", "paidup capital", "paid up capital rs", "paid up capital inr"],
  authorised: ["authorised capital", "authorized capital", "authorised capital rs", "authorized capital rs"],
  size: ["capital", "turnover", "annual turnover", "revenue", "annual revenue", "net worth", "networth"],
  priority: ["priority", "nexora priority", "lead priority"],
} as const;
export type SourceKey = keyof typeof SOURCE_ALIASES;
export type SourceColumns = Partial<Record<SourceKey, string>>;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Find each known column in a sheet's headers: exact alias first, then a header that contains a longer alias. */
export function detectSourceColumns(headers: string[]): SourceColumns {
  const byNorm = new Map(headers.map((h) => [norm(h), h]));
  const used = new Set<string>();
  const out: SourceColumns = {};
  // Capital columns first so "paid up capital" is not taken by the looser "capital".
  const order: SourceKey[] = ["paid_up", "authorised", "contact_name", "company_name", "phone", "email", "website", "state", "pincode", "address", "city", "industry", "requirement", "size", "priority"];
  for (const key of order) {
    const names = SOURCE_ALIASES[key];
    let hit = names.map((n) => byNorm.get(norm(n))).find((h) => h && !used.has(h));
    if (!hit) hit = headers.find((h) => !used.has(h) && names.some((n) => n.length > 4 && norm(h).includes(norm(n))));
    if (hit) { out[key] = hit; used.add(hit); }
  }
  return out;
}

/** Index of the header row: the row in the first 15 that names the most known columns (title rows above it are skipped). */
export function findHeaderRow(matrix: unknown[][]): number {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    const cells = (matrix[i] ?? []).map((c) => String(c ?? "").trim()).filter(Boolean);
    if (cells.length < 2) continue;
    const score = Object.keys(detectSourceColumns(cells)).length;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

const KARNATAKA_PLACES = [
  "karnataka", "bengaluru", "bangalore", "mysuru", "mysore", "mangaluru", "mangalore", "hubballi", "hubli", "dharwad",
  "belagavi", "belgaum", "kalaburagi", "gulbarga", "davanagere", "davangere", "ballari", "bellary", "shivamogga", "shimoga",
  "tumakuru", "tumkur", "udupi", "hassan", "mandya", "bidar", "vijayapura", "bijapur", "raichur", "chitradurga", "kolar",
  "chikkamagaluru", "chikmagalur", "kodagu", "madikeri", "chamarajanagar", "ramanagara", "bagalkot", "gadag", "haveri",
  "koppal", "yadgir", "karwar", "uttara kannada", "dakshina kannada", "chikkaballapur", "whitefield", "electronic city",
];
const KA_RE = new RegExp(`\\b(${KARNATAKA_PLACES.join("|")})\\b`, "i");
const KA_PIN_RE = /\b5[6-9]\d{4}\b/; // Karnataka PIN codes run 560001-591xxx
const STATE_KA_RE = /^\s*(karnataka|ka|kar)\s*$/i;

/** A filled-in state decides; city, address and PIN code decide only when the state is blank. */
export function isKarnataka(v: { state?: string; city?: string; address?: string; pincode?: string }): boolean {
  const state = (v.state ?? "").trim();
  if (state) return STATE_KA_RE.test(state) || /karnataka/i.test(state);
  const text = `${v.city ?? ""} ${v.address ?? ""}`;
  return KA_RE.test(text) || /^5[6-9]\d{4}$/.test((v.pincode ?? "").trim()) || KA_PIN_RE.test(v.address ?? "");
}

/** "₹12.5 Cr", "Rs 50 lakh", "1,00,00,000", "2.5e7" -> rupees. Unreadable -> null. */
export function parseMoney(raw: string | undefined | null): number | null {
  const s = String(raw ?? "").toLowerCase().replace(/,/g, "");
  const m = s.match(/(\d+(?:\.\d+)?(?:e\d+)?)/);
  if (!m) return null;
  let n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  if (/\b(cr|crore|crores)\b/.test(s)) n *= CRORE;
  else if (/\b(l|lac|lacs|lakh|lakhs)\b/.test(s)) n *= LAKH;
  return n;
}

/**
 * Priority 1 to 4:
 * 1 Karnataka, capital at or above the line (10 lakh by default)
 * 2 Karnataka, below the line or unknown
 * 3 Other states, at or above the line
 * 4 Other states, below the line or unknown
 * Inside a priority, bigger capital comes first (see compareRanked).
 */
export function rankPriority(karnataka: boolean, capital: number | null, minCapital = DEFAULT_MIN_CAPITAL): 1 | 2 | 3 | 4 {
  const big = capital !== null && capital >= minCapital;
  if (karnataka) return big ? 1 : 2;
  return big ? 3 : 4;
}

export const PRIORITY_MEANING: Record<1 | 2 | 3 | 4, string> = {
  1: "Karnataka, capital 10 lakh or more",
  2: "Karnataka, smaller or unknown capital",
  3: "Other states, capital 10 lakh or more",
  4: "Other states, smaller or unknown capital",
};

export function formatCapital(v: number | null): string {
  if (v === null) return "";
  return v >= CRORE ? `capital ${(v / CRORE).toFixed(1)} Cr` : `capital ${(v / LAKH).toFixed(1)} L`;
}

/** The canonical columns bulk imports send to the server (they map 1:1 to IMPORT_FIELDS). */
export const BULK_HEADERS = ["Contact name", "Company", "Phone", "Email", "Website", "Location", "Industry", "Requirement", "Source detail", "Tags", "Priority"] as const;
export const BULK_MAPPING = {
  contact_name: "Contact name", company_name: "Company", phone: "Phone", email: "Email", website: "Website", location: "Location",
  industry: "Industry", requirement: "Requirement", source_detail: "Source detail", tags: "Tags", priority: "Priority",
} as const;

/** One ranked row, stored as a tuple in BULK_HEADERS order to keep memory low for very big lists. */
export interface RankedRow { cells: string[]; priority: 1 | 2 | 3 | 4; capital: number | null; key: string }

/** Turn one source row into a ranked canonical row; null when it has no name, company, phone or email. */
export function rankRow(get: (k: SourceKey) => string, sourceLabel: string, minCapital = DEFAULT_MIN_CAPITAL): RankedRow | null {
  const name = get("contact_name"), company = get("company_name"), phone = get("phone"), email = get("email").toLowerCase();
  if (!name && !company && !phone && !email) return null;
  const city = get("city"), state = get("state"), address = get("address"), pincode = get("pincode");
  const ka = isKarnataka({ state, city, address, pincode });
  const capital = parseMoney(get("paid_up")) ?? parseMoney(get("authorised")) ?? parseMoney(get("size"));
  const priority = rankPriority(ka, capital, minCapital);
  const location = (city || state ? [city, state].filter(Boolean).join(", ") : address).slice(0, 190);
  const tags = [ka ? "karnataka" : "", formatCapital(capital)].filter(Boolean).join(",");
  const digits = phone.replace(/\D/g, "").slice(-10);
  const key = digits.length === 10 ? `p:${digits}` : email ? `e:${email}` : `c:${company.toLowerCase()}|${location.toLowerCase()}|${name.toLowerCase()}`;
  return {
    cells: [name, company, phone, email, get("website"), location, get("industry").slice(0, 120), get("requirement").slice(0, 900), sourceLabel.slice(0, 120), tags, String(priority)],
    priority, capital, key,
  };
}

/** Priority first, then bigger capital first; unknown capital last within its priority. */
export function compareRanked(a: RankedRow, b: RankedRow): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return (b.capital ?? -1) - (a.capital ?? -1);
}

/** Drop repeats across every file (same phone, else email, else company + location + name), keeping the first seen. */
export function dedupeRanked(rows: RankedRow[]): { rows: RankedRow[]; duplicates: number } {
  const seen = new Set<string>();
  const out: RankedRow[] = [];
  for (const r of rows) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    out.push(r);
  }
  return { rows: out, duplicates: rows.length - out.length };
}
