// Pure lead-import logic: parse, map columns, validate, normalise, find
// in-file duplicates, and build the error report. No I/O; unit-tested.
import Papa from "papaparse";
import type { CountryCode } from "libphonenumber-js";
import { normalizePhone } from "@/lib/phone";

export const IMPORT_FIELDS = [
  { key: "contact_name", label: "Contact name", aliases: ["name", "full name", "contact", "contact name", "person"] },
  { key: "company_name", label: "Company", aliases: ["company", "business", "organisation", "organization", "brand", "company name"] },
  { key: "phone", label: "Phone", aliases: ["phone", "mobile", "phone number", "mobile number", "contact number", "whatsapp", "number"] },
  { key: "email", label: "Email", aliases: ["email", "e-mail", "email address", "mail"] },
  { key: "website", label: "Website", aliases: ["website", "url", "site", "web"] },
  { key: "location", label: "Location", aliases: ["location", "city", "area", "address"] },
  { key: "industry", label: "Industry", aliases: ["industry", "sector", "category"] },
  { key: "requirement", label: "Requirement", aliases: ["requirement", "requirements", "need", "message", "enquiry", "inquiry", "notes"] },
  { key: "source_detail", label: "Source detail", aliases: ["source", "source detail", "lead source", "channel"] },
  { key: "campaign_name", label: "Campaign", aliases: ["campaign", "campaign name"] },
  { key: "tags", label: "Tags (comma separated)", aliases: ["tags", "labels"] },
  { key: "priority", label: "Priority (1 = highest, 9 = lowest)", aliases: ["priority", "nexora priority", "lead priority"] },
] as const;
export type ImportFieldKey = (typeof IMPORT_FIELDS)[number]["key"];
export type ColumnMapping = Partial<Record<ImportFieldKey, string>>;

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCsv(text: string): ParsedSheet {
  const res = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = (res.meta.fields ?? []).filter((h) => h.length > 0);
  if (headers.length === 0) throw new Error("The file has no header row.");
  return { headers, rows: res.data.map((r) => cleanRow(r, headers)) };
}

/** Convert rows from an XLSX reader (array of arrays, first row = headers). */
export function sheetFromMatrix(matrix: unknown[][]): ParsedSheet {
  if (matrix.length === 0) throw new Error("The sheet is empty.");
  const headers = matrix[0].map((h) => String(h ?? "").trim());
  const rows = matrix.slice(1)
    .filter((r) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ""))
    .map((r) => {
      const o: Record<string, string> = {};
      headers.forEach((h, i) => {
        if (h) o[h] = cellToString(r[i]);
      });
      return o;
    });
  return { headers: headers.filter(Boolean), rows };
}

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  // Spreadsheets often store phone numbers as numbers (e.g. 919812345678).
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  return String(v).trim();
}

function cleanRow(r: Record<string, string>, headers: string[]) {
  const o: Record<string, string> = {};
  for (const h of headers) o[h] = (r[h] ?? "").toString().trim();
  return o;
}

export function suggestMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<string>();
  for (const field of IMPORT_FIELDS) {
    const hit = headers.find((h) => !used.has(h) && (field.aliases as readonly string[]).includes(h.toLowerCase().trim()));
    if (hit) {
      mapping[field.key] = hit;
      used.add(hit);
    }
  }
  return mapping;
}

export interface NormalizedImportRow {
  contact_name: string | null;
  company_name: string | null;
  phone_raw: string | null;
  phone_e164: string | null;
  email: string | null;
  website: string | null;
  location: string | null;
  industry: string | null;
  requirement: string | null;
  source_detail: string | null;
  campaign_name: string | null;
  tags: string[];
  /** 1 (highest) to 9; null means the lead source's default priority. */
  priority: number | null;
}

export interface ValidatedRow {
  rowNumber: number; // 1-based data row number (header is row 0)
  raw: Record<string, string>;
  normalized: NormalizedImportRow | null;
  errors: string[];
  warnings: string[];
  inFileDuplicateOf: number | null;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function validateRows(sheet: ParsedSheet, mapping: ColumnMapping, country: CountryCode = "IN"): ValidatedRow[] {
  if (sheet.rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`The file has ${sheet.rows.length} rows; the limit is ${MAX_IMPORT_ROWS} per import.`);
  }
  const get = (r: Record<string, string>, k: ImportFieldKey) => {
    const col = mapping[k];
    const v = col ? (r[col] ?? "").trim() : "";
    return v === "" ? null : v;
  };
  const seenPhone = new Map<string, number>();
  const seenEmail = new Map<string, number>();

  return sheet.rows.map((raw, i) => {
    const rowNumber = i + 1;
    const errors: string[] = [];
    const warnings: string[] = [];
    const phoneRaw = get(raw, "phone");
    const phoneE164 = normalizePhone(phoneRaw, country);
    if (phoneRaw && !phoneE164) warnings.push(`Phone "${phoneRaw}" could not be normalised; it will be flagged for correction.`);
    let email = get(raw, "email")?.toLowerCase() ?? null;
    if (email && !EMAIL_RE.test(email)) {
      errors.push(`Email "${email}" is not valid.`);
      email = null;
    }
    const normalized: NormalizedImportRow = {
      contact_name: clip(get(raw, "contact_name"), 200),
      company_name: clip(get(raw, "company_name"), 200),
      phone_raw: phoneRaw,
      phone_e164: phoneE164,
      email,
      website: clip(get(raw, "website"), 300),
      location: clip(get(raw, "location"), 200),
      industry: clip(get(raw, "industry"), 120),
      requirement: clip(get(raw, "requirement"), 4000),
      source_detail: clip(get(raw, "source_detail"), 300),
      campaign_name: clip(get(raw, "campaign_name"), 300),
      tags: (get(raw, "tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 20),
      priority: null,
    };
    const priorityRaw = get(raw, "priority");
    if (priorityRaw) {
      const n = Number(priorityRaw);
      if (Number.isInteger(n) && n >= 1 && n <= 9) normalized.priority = n;
      else warnings.push(`Priority "${priorityRaw}" is not a whole number from 1 to 9; the source's default priority is used.`);
    }
    if (!normalized.contact_name && !normalized.company_name && !phoneRaw && !normalized.email) {
      errors.push("Row has no name, company, phone or email.");
    }
    let inFileDuplicateOf: number | null = null;
    if (phoneE164) {
      if (seenPhone.has(phoneE164)) inFileDuplicateOf = seenPhone.get(phoneE164)!;
      else seenPhone.set(phoneE164, rowNumber);
    }
    if (normalized.email && inFileDuplicateOf === null) {
      if (seenEmail.has(normalized.email)) inFileDuplicateOf = seenEmail.get(normalized.email)!;
      else seenEmail.set(normalized.email, rowNumber);
    }
    if (inFileDuplicateOf !== null) warnings.push(`Same phone or email as row ${inFileDuplicateOf} in this file.`);
    return { rowNumber, raw, normalized: errors.length ? null : normalized, errors, warnings, inFileDuplicateOf };
  });
}

function clip(v: string | null, max: number) {
  return v ? v.slice(0, max) : null;
}

/** CSV error report: original columns plus row number, result and messages. */
export function buildErrorReport(
  headers: string[],
  rows: { rowNumber: number; raw: Record<string, string>; result: string; messages: string[] }[],
): string {
  const data = rows.map((r) => ({
    row: r.rowNumber,
    result: r.result,
    messages: r.messages.join(" | "),
    ...Object.fromEntries(headers.map((h) => [h, neutraliseFormula(r.raw[h] ?? "")])),
  }));
  return Papa.unparse(data, { columns: ["row", "result", "messages", ...headers] });
}

/** Prevent CSV formula injection when the report is opened in a spreadsheet. */
export function neutraliseFormula(v: string) {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}
