"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { runAction } from "@/server/action";
import { BULK_PART_ROWS, startImportFromRows, commitImport, importErrorReport, previewImport, setImportRowAction, startImport } from "@/server/crm/imports";
import { AppError } from "@/lib/result";

export async function startImportAction(form: FormData) {
  return runAction(z.object({ source: z.string().regex(/^[a-z_]+$/) }), { source: form.get("source") }, async (ctx, d) => {
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("validation", "Choose a file to upload.");
    return startImport(ctx, { name: file.name, type: file.type, bytes: await file.arrayBuffer() }, d.source);
  });
}
export async function previewImportAction(input: unknown) {
  return runAction(z.object({ batchId: z.uuid(), mapping: z.record(z.string(), z.string()), country: z.string().regex(/^[A-Z]{2}$/).default("IN") }), input,
    (ctx, d) => previewImport(ctx, d.batchId, Object.fromEntries(Object.entries(d.mapping).filter(([, v]) => v)), d.country));
}
export async function setRowActionAction(input: unknown) {
  return runAction(z.object({ batchId: z.uuid(), rowNumber: z.number().int().min(1), action: z.enum(["create", "update", "skip"]) }), input,
    async (ctx, d) => { await setImportRowAction(ctx, d.batchId, d.rowNumber, d.action); return true; });
}
export async function commitImportAction(input: unknown) {
  return runAction(z.object({ batchId: z.uuid() }), input, async (ctx, d) => {
    const r = await commitImport(ctx, d.batchId);
    revalidatePath("/leads");
    return r;
  });
}
export async function errorReportAction(input: unknown) {
  return runAction(z.object({ batchId: z.uuid() }), input, (ctx, d) => importErrorReport(ctx, d.batchId));
}
export async function startBulkPartAction(input: unknown) {
  return runAction(z.object({
    label: z.string().min(1).max(200),
    source: z.string().regex(/^[a-z_]+$/),
    rows: z.array(z.array(z.string().max(1000)).max(20)).min(1).max(BULK_PART_ROWS),
  }), input, (ctx, d) => startImportFromRows(ctx, d.label, d.rows, d.source));
}
