import { describe, expect, it } from "vitest";
import { parseCsv, sheetFromMatrix, suggestMapping, validateRows, buildErrorReport, neutraliseFormula } from "@/lib/import/leads-import";
import { normalizePhone, telHref } from "@/lib/phone";
import { buildLeadRow, rangeWindow } from "@/server/crm/leads";
import { callLogSchema, leadInputSchema } from "@/server/crm/schemas";

describe("phone normalisation", () => {
  it("handles Indian formats", () => {
    expect(normalizePhone("098123 45678")).toBe("+919812345678");
    expect(normalizePhone("+91-98123-45678")).toBe("+919812345678");
    expect(normalizePhone("919812345678")).toBe("+919812345678");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(telHref("+91 98123 45678")).toBe("tel:+919812345678");
  });
});

describe("import parsing", () => {
  it("parses CSV with BOM and maps common headers", () => {
    const s = parseCsv("\uFEFFFull Name,Mobile Number,E-mail,Business\nA,9812345678,a@x.in,ACo\n");
    expect(s.headers).toEqual(["Full Name", "Mobile Number", "E-mail", "Business"]);
    expect(suggestMapping(s.headers)).toEqual({ contact_name: "Full Name", phone: "Mobile Number", email: "E-mail", company_name: "Business" });
  });

  it("reads spreadsheet matrices, keeping numeric phones intact", () => {
    const s = sheetFromMatrix([["Name", "Phone"], ["A", 919812345678], [null, null]]);
    expect(s.rows).toEqual([{ Name: "A", Phone: "919812345678" }]);
  });

  it("validates rows, flags in-file duplicates and bad values", () => {
    const sheet = parseCsv("Name,Phone,Email\nA,9812345678,a@x.in\nB,09812345678,\nC,,bad\n,,\nD,123,\n");
    const rows = validateRows(sheet, { contact_name: "Name", phone: "Phone", email: "Email" });
    expect(rows[1].inFileDuplicateOf).toBe(1);
    expect(rows[2].errors[0]).toMatch(/not valid/);
    expect(rows[3].normalized?.phone_e164).toBeNull();
    expect(rows[3].warnings[0]).toMatch(/could not be normalised/);
  });

  it("neutralises spreadsheet formulas in the error report", () => {
    expect(neutraliseFormula("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    const csv = buildErrorReport(["Name"], [{ rowNumber: 2, raw: { Name: "=cmd" }, result: "error", messages: ["x"] }]);
    expect(csv).toContain("'=cmd");
  });
});

describe("lead rules", () => {
  it("defaults priority from source and never sets qualification fields", () => {
    const input = leadInputSchema.parse({ contact_name: "A", phone: "9812345678", source: "meta" });
    const row = buildLeadRow(input, 2, "u1");
    expect(row.priority).toBe(2);
    expect(row.original_source).toBe("meta");
    expect(row.phone_e164).toBe("+919812345678");
    expect(row).not.toHaveProperty("qualified_at");
    expect(row).not.toHaveProperty("status");
  });

  it("requires some contact detail", () => {
    expect(leadInputSchema.safeParse({ source: "manual" }).success).toBe(false);
  });

  it("enforces call outcome rules", () => {
    const base = { lead_id: "00000000-0000-4000-8000-000000000000", client_request_id: "abcdefgh" };
    expect(callLogSchema.safeParse({ ...base, outcome: "connected" }).success).toBe(false);
    expect(callLogSchema.safeParse({ ...base, outcome: "connected", notes: "ok" }).success).toBe(true);
    expect(callLogSchema.safeParse({ ...base, outcome: "no_answer", notes: "x" }).success).toBe(false);
    expect(callLogSchema.safeParse({ ...base, outcome: "wrong_number" }).success).toBe(true);
  });

  it("computes IST calendar windows", () => {
    const now = new Date("2026-12-25T20:00:00Z"); // 01:30 IST on 26 Dec
    const w = rangeWindow("today", now);
    expect(w.from?.toISOString()).toBe("2026-12-25T18:30:00.000Z");
    expect(w.to?.toISOString()).toBe("2026-12-26T18:30:00.000Z");
    expect(rangeWindow("overdue", now)).toEqual({ to: now });
  });
});

describe("import priority column", () => {
  it("keeps a 1-9 priority, warns and falls back on anything else", () => {
    const sheet = parseCsv("Company,Priority\nA Pvt Ltd,1\nB Pvt Ltd,12\nC Pvt Ltd,\n");
    const rows = validateRows(sheet, { company_name: "Company", priority: "Priority" });
    expect(rows.map((r) => r.normalized?.priority)).toEqual([1, null, null]);
    expect(rows[1].warnings.join(" ")).toMatch(/1 to 9/);
    expect(suggestMapping(sheet.headers).priority).toBe("Priority");
  });
});
