import { z } from "zod";
import type { CountryCode } from "libphonenumber-js";
import { AppError } from "@/lib/result";
import { require, unwrap, type Ctx } from "@/server/context";
import { sourcePriority } from "./leads";
import { BULK_HEADERS } from "@/lib/import/rank";
import {
  buildErrorReport, MAX_IMPORT_BYTES, parseCsv, sheetFromMatrix, suggestMapping, validateRows,
  IMPORT_FIELDS, type ColumnMapping, type NormalizedImportRow, type ParsedSheet,
} from "@/lib/import/leads-import";

const ALLOWED_EXT = /\.(csv|xlsx)$/i;

export async function parseUpload(fileName: string, bytes: ArrayBuffer): Promise<ParsedSheet> {
  if (bytes.byteLength === 0) throw new AppError("validation", "The file is empty.");
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new AppError("validation", "Files are limited to 5 MB per import.");
  if (!ALLOWED_EXT.test(fileName)) throw new AppError("validation", "Upload a .csv or .xlsx file.");
  try {
    if (/\.csv$/i.test(fileName)) return parseCsv(new TextDecoder("utf-8").decode(bytes));
    const { readSheet } = await import("read-excel-file/node");
    const matrix = await readSheet(Buffer.from(bytes), 1);
    return sheetFromMatrix(matrix as unknown as unknown[][]);
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("validation", `Could not read the file: ${(e as Error).message}`);
  }
}

/** Step 1: store the original file privately, create the batch and stage raw rows. */
export async function startImport(ctx: Ctx, file: { name: string; type: string; bytes: ArrayBuffer }, sourceCode: string) {
  require(ctx, "leads.import");
  const sheet = await parseUpload(file.name, file.bytes);
  if (sheet.rows.length === 0) throw new AppError("validation", "The file has a header row but no data rows.");
  await sourcePriority(ctx, sourceCode); // validates the source

  const batch = unwrap(
    await ctx.supabase.from("lead_import_batches").insert({
      file_name: file.name.slice(0, 200),
      source_code: sourceCode,
      total_rows: sheet.rows.length,
      uploaded_by: ctx.user.id,
      column_mapping: { headers: sheet.headers },
    }).select("id").single(),
  ) as { id: string };

  const path = `batches/${batch.id}/${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const up = await ctx.supabase.storage.from("imports").upload(path, file.bytes, {
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (!up.error) {
    unwrap(await ctx.supabase.from("lead_import_batches").update({ storage_path: path }).eq("id", batch.id).select("id"));
  }

  for (let i = 0; i < sheet.rows.length; i += 500) {
    const chunk = sheet.rows.slice(i, i + 500).map((raw, j) => ({ batch_id: batch.id, row_number: i + j + 1, raw }));
    unwrap(await ctx.supabase.from("lead_import_rows").insert(chunk).select("id"));
  }
  return {
    batchId: batch.id,
    headers: sheet.headers,
    suggestedMapping: suggestMapping(sheet.headers),
    sample: sheet.rows.slice(0, 5),
    totalRows: sheet.rows.length,
    fileStored: !up.error,
  };
}

/**
 * Bulk import step 1: the browser has already read, ranked and de-duplicated the files and sends one part
 * (up to BULK_PART_ROWS rows in the fixed BULK_HEADERS columns). Creates the batch and stages the rows.
 */
export const BULK_PART_ROWS = 2000;
export async function startImportFromRows(ctx: Ctx, label: string, rows: string[][], sourceCode: string) {
  require(ctx, "leads.import");
  if (rows.length === 0) throw new AppError("validation", "This part has no rows.");
  if (rows.length > BULK_PART_ROWS) throw new AppError("validation", `Send at most ${BULK_PART_ROWS} rows per part.`);
  await sourcePriority(ctx, sourceCode);
  const headers = [...BULK_HEADERS];
  const batch = unwrap(
    await ctx.supabase.from("lead_import_batches").insert({
      file_name: label.slice(0, 200), source_code: sourceCode, total_rows: rows.length, uploaded_by: ctx.user.id,
      column_mapping: { headers },
    }).select("id").single(),
  ) as { id: string };
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((cells, j) => ({
      batch_id: batch.id, row_number: i + j + 1,
      raw: Object.fromEntries(headers.map((h, k) => [h, String(cells[k] ?? "").slice(0, 1000)])),
    }));
    unwrap(await ctx.supabase.from("lead_import_rows").insert(chunk).select("id"));
  }
  return { batchId: batch.id, totalRows: rows.length };
}

const mappingSchema = z.partialRecord(z.enum(IMPORT_FIELDS.map((f) => f.key) as [string, ...string[]]), z.string().min(1));

async function loadRows(ctx: Ctx, batchId: string) {
  const out: { row_number: number; raw: Record<string, string>; normalized: NormalizedImportRow | null; errors: string[]; duplicate_lead_ids: string[]; action: string; result: string | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const page = unwrap(
      await ctx.supabase.from("lead_import_rows").select("row_number,raw,normalized,errors,duplicate_lead_ids,action,result")
        .eq("batch_id", batchId).order("row_number").range(from, from + 999),
    ) as typeof out;
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

async function getBatch(ctx: Ctx, batchId: string) {
  const b = unwrap(await ctx.supabase.from("lead_import_batches").select("*").eq("id", batchId).maybeSingle()) as
    | { id: string; status: string; source_code: string; column_mapping: { headers?: string[]; mapping?: ColumnMapping }; default_country: string; file_name: string; total_rows: number }
    | null;
  if (!b) throw new AppError("not_found", "Import batch not found.");
  return b;
}

/** Step 2: apply the column mapping, validate, normalise and look for duplicates. */
export async function previewImport(ctx: Ctx, batchId: string, rawMapping: unknown, country = "IN") {
  require(ctx, "leads.import");
  const mapping = mappingSchema.parse(rawMapping) as ColumnMapping;
  if (!mapping.contact_name && !mapping.company_name && !mapping.phone && !mapping.email) {
    throw new AppError("validation", "Map at least one of name, company, phone or email.");
  }
  const batch = await getBatch(ctx, batchId);
  if (!["uploaded", "mapped", "previewed"].includes(batch.status)) throw new AppError("rule_violation", "This import has already run.");
  const headers = batch.column_mapping.headers ?? [];
  for (const col of Object.values(mapping)) {
    if (!headers.includes(col!)) throw new AppError("validation", `Column "${col}" is not in the file.`);
  }
  const staged = await loadRows(ctx, batchId);
  const validated = validateRows({ headers, rows: staged.map((r) => r.raw) }, mapping, country as CountryCode);

  // Existing leads with the same phone or email (duplicate suggestions, never auto-merge).
  const phones = [...new Set(validated.map((v) => v.normalized?.phone_e164).filter(Boolean))] as string[];
  const emails = [...new Set(validated.map((v) => v.normalized?.email).filter(Boolean))] as string[];
  const existing: { id: string; phone_e164: string | null; email: string | null }[] = [];
  for (let i = 0; i < phones.length; i += 200) {
    existing.push(...(unwrap(await ctx.supabase.from("leads").select("id,phone_e164,email").in("phone_e164", phones.slice(i, i + 200)).is("merged_into_id", null)) as typeof existing));
  }
  for (let i = 0; i < emails.length; i += 200) {
    existing.push(...(unwrap(await ctx.supabase.from("leads").select("id,phone_e164,email").in("email", emails.slice(i, i + 200)).is("merged_into_id", null)) as typeof existing));
  }

  let errors = 0, duplicates = 0, ready = 0;
  const updates = validated.map((v) => {
    const dupIds = v.normalized
      ? [...new Set(existing.filter((e) => (v.normalized!.phone_e164 && e.phone_e164 === v.normalized!.phone_e164) || (v.normalized!.email && e.email === v.normalized!.email)).map((e) => e.id))]
      : [];
    const action = v.errors.length ? "skip" : dupIds.length || v.inFileDuplicateOf ? "skip" : "create";
    if (v.errors.length) errors++;
    else if (dupIds.length || v.inFileDuplicateOf) duplicates++;
    else ready++;
    return {
      batch_id: batchId,
      row_number: v.rowNumber,
      raw: v.raw,
      normalized: v.normalized,
      errors: [...v.errors, ...v.warnings.map((w) => `warning: ${w}`)],
      duplicate_lead_ids: dupIds,
      action,
    };
  });
  for (let i = 0; i < updates.length; i += 500) {
    unwrap(await ctx.supabase.from("lead_import_rows").upsert(updates.slice(i, i + 500), { onConflict: "batch_id,row_number" }).select("id"));
  }
  unwrap(
    await ctx.supabase.from("lead_import_batches").update({
      status: "previewed", default_country: country, column_mapping: { headers, mapping },
    }).eq("id", batchId).select("id"),
  );
  return { total: validated.length, ready, duplicates, errors, rows: updates.slice(0, 200) };
}

export async function setImportRowAction(ctx: Ctx, batchId: string, rowNumber: number, action: "create" | "update" | "skip") {
  require(ctx, "leads.import");
  const row = unwrap(
    await ctx.supabase.from("lead_import_rows").select("errors,duplicate_lead_ids,normalized").eq("batch_id", batchId).eq("row_number", rowNumber).maybeSingle(),
  ) as { errors: string[]; duplicate_lead_ids: string[]; normalized: unknown } | null;
  if (!row) throw new AppError("not_found", "Row not found.");
  if (action !== "skip" && !row.normalized) throw new AppError("rule_violation", "Rows with errors can only be skipped.");
  if (action === "update" && row.duplicate_lead_ids.length !== 1) {
    throw new AppError("rule_violation", "Update needs exactly one matching existing lead.");
  }
  unwrap(await ctx.supabase.from("lead_import_rows").update({ action }).eq("batch_id", batchId).eq("row_number", rowNumber).select("id"));
}

/** Step 3: run the confirmed import. Create rows become leads; update rows fill blanks on the matched lead. */
export async function commitImport(ctx: Ctx, batchId: string) {
  require(ctx, "leads.import", "leads.write");
  const batch = await getBatch(ctx, batchId);
  if (batch.status !== "previewed") throw new AppError("rule_violation", "Preview the import before confirming it.");
  // Claim the batch so a double-click cannot import twice.
  const claimed = unwrap(
    await ctx.supabase.from("lead_import_batches").update({ status: "importing" }).eq("id", batchId).eq("status", "previewed").select("id"),
  ) as unknown[];
  if (claimed.length === 0) throw new AppError("conflict", "This import is already running.");

  const priority = await sourcePriority(ctx, batch.source_code);
  const rows = await loadRows(ctx, batchId);
  let created = 0, updated = 0, skipped = 0, failed = 0;
  const results: { row_number: number; result: string; lead_id: string | null; errors?: string[] }[] = [];

  const toCreate = rows.filter((r) => r.action === "create" && r.normalized);
  for (let i = 0; i < toCreate.length; i += 200) {
    const chunk = toCreate.slice(i, i + 200);
    const res = await ctx.supabase.from("leads").insert(
      chunk.map((r) => ({
        ...r.normalized!,
        phone_needs_correction: Boolean(r.normalized!.phone_raw && !r.normalized!.phone_e164),
        original_source: batch.source_code,
        import_batch_id: batchId,
        priority: r.normalized!.priority ?? priority,
        created_by: ctx.user.id,
      })),
    ).select("id");
    if (res.error) {
      // Fall back row by row so one bad row does not sink the chunk.
      for (const r of chunk) {
        const one = await ctx.supabase.from("leads").insert({
          ...r.normalized!, original_source: batch.source_code, import_batch_id: batchId, priority: r.normalized!.priority ?? priority, created_by: ctx.user.id,
          phone_needs_correction: Boolean(r.normalized!.phone_raw && !r.normalized!.phone_e164),
        }).select("id").single();
        if (one.error) { failed++; results.push({ row_number: r.row_number, result: "error", lead_id: null, errors: [...r.errors, one.error.message] }); }
        else { created++; results.push({ row_number: r.row_number, result: "created", lead_id: one.data.id }); }
      }
    } else {
      res.data.forEach((d, j) => { created++; results.push({ row_number: chunk[j].row_number, result: "created", lead_id: d.id }); });
    }
  }

  for (const r of rows.filter((x) => x.action === "update" && x.normalized && x.duplicate_lead_ids.length === 1)) {
    const leadId = r.duplicate_lead_ids[0];
    const cur = (await ctx.supabase.from("leads").select("contact_name,company_name,email,phone_e164,website,location,industry,requirement").eq("id", leadId).maybeSingle()).data as Record<string, string | null> | null;
    if (!cur) { failed++; results.push({ row_number: r.row_number, result: "error", lead_id: null, errors: ["Matched lead not visible to you."] }); continue; }
    const patch: Record<string, string> = {};
    for (const k of ["contact_name", "company_name", "email", "phone_e164", "website", "location", "industry", "requirement"] as const) {
      const v = (r.normalized as unknown as Record<string, string | null>)[k];
      if (!cur[k] && v) patch[k] = v;
    }
    if (Object.keys(patch).length) {
      const u = await ctx.supabase.from("leads").update(patch).eq("id", leadId).select("id");
      if (u.error) { failed++; results.push({ row_number: r.row_number, result: "error", lead_id: leadId, errors: [u.error.message] }); continue; }
      await ctx.supabase.from("lead_activities").insert({ lead_id: leadId, kind: "note", actor_id: ctx.user.id, body: `Filled ${Object.keys(patch).join(", ")} from import ${batch.file_name} row ${r.row_number}.` });
    }
    updated++;
    results.push({ row_number: r.row_number, result: "updated", lead_id: leadId });
  }

  for (const r of rows.filter((x) => x.action === "skip" || !x.normalized)) {
    const isError = !r.normalized;
    if (isError) failed++; else skipped++;
    results.push({ row_number: r.row_number, result: isError ? "error" : "skipped", lead_id: null });
  }

  // Keep only what the error report needs: rows that were skipped or failed. Rows that became (or filled) a lead
  // are deleted, because the lead itself now holds that data; keeping a second copy only used database space.
  const byRow = new Map(rows.map((r) => [r.row_number, r]));
  const writes = results.filter((r) => r.result === "skipped" || r.result === "error").map((r) => {
    const src = byRow.get(r.row_number)!;
    return {
      batch_id: batchId, row_number: r.row_number, raw: src.raw, normalized: src.normalized, action: src.action,
      duplicate_lead_ids: src.duplicate_lead_ids, errors: r.errors ?? src.errors, result: r.result, lead_id: r.lead_id,
    };
  });
  for (let i = 0; i < writes.length; i += 500) {
    unwrap(await ctx.supabase.from("lead_import_rows").upsert(writes.slice(i, i + 500), { onConflict: "batch_id,row_number" }).select("id"));
  }
  unwrap(await ctx.supabase.from("lead_import_rows").delete().eq("batch_id", batchId).is("result", null).select("id"));
  unwrap(
    await ctx.supabase.from("lead_import_batches").update({
      status: "imported", created_count: created, updated_count: updated, skipped_count: skipped, error_count: failed,
      completed_at: new Date().toISOString(),
    }).eq("id", batchId).select("id"),
  );
  return { created, updated, skipped, errors: failed };
}

export async function importErrorReport(ctx: Ctx, batchId: string) {
  require(ctx, "leads.import");
  const batch = await getBatch(ctx, batchId);
  const rows = await loadRows(ctx, batchId);
  const csv = buildErrorReport(
    batch.column_mapping.headers ?? [],
    rows.filter((r) => r.result !== "created" && r.result !== "updated").map((r) => ({
      rowNumber: r.row_number,
      raw: r.raw,
      result: r.result ?? (r.normalized ? "pending" : "error"),
      messages: r.duplicate_lead_ids.length ? [...r.errors, `matches existing lead(s): ${r.duplicate_lead_ids.join(", ")}`] : r.errors,
    })),
  );
  return { fileName: batch.file_name.replace(/\.[^.]+$/, "") + "-import-report.csv", csv };
}
