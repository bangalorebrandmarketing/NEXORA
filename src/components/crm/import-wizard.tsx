"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { commitImportAction, errorReportAction, previewImportAction, setRowActionAction, startImportAction } from "@/app/(app)/leads/import/actions";
import { IMPORT_FIELDS, MAX_IMPORT_BYTES } from "@/lib/import/leads-import";
import { Alert, Badge, Button, Card, Field, Input, Select } from "@/components/ui";

type Started = { batchId: string; headers: string[]; suggestedMapping: Record<string, string>; sample: Record<string, string>[]; totalRows: number; fileStored: boolean };
type Preview = { total: number; ready: number; duplicates: number; errors: number; rows: { row_number: number; raw: Record<string, string>; errors: string[]; duplicate_lead_ids: string[]; action: string }[] };

export function ImportWizard({ sources }: { sources: { code: string; name: string }[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<Started | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; errors: number } | null>(null);

  const upload = (form: FormData) => start(async () => {
    setError(null);
    const file = form.get("file");
    if (file instanceof File && file.size > MAX_IMPORT_BYTES) {
      return setError(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is 5 MB and 5,000 rows per import. Split bigger files with the NEXORA data toolkit (docs/LOCAL-DATA.md).`);
    }
    let r: Awaited<ReturnType<typeof startImportAction>>;
    try { r = await startImportAction(form); }
    catch { return setError("The upload did not reach the server. Check the file is under 5 MB and try again."); }
    if (!r.ok) return setError(r.error.message);
    setStarted(r.data); setMapping(r.data.suggestedMapping); setPreview(null); setResult(null);
  });
  const runPreview = () => start(async () => {
    setError(null);
    const r = await previewImportAction({ batchId: started!.batchId, mapping });
    if (!r.ok) return setError(r.error.message);
    setPreview(r.data);
  });
  const setAction = (rowNumber: number, action: "create" | "update" | "skip") => start(async () => {
    const r = await setRowActionAction({ batchId: started!.batchId, rowNumber, action });
    if (!r.ok) return setError(r.error.message);
    setPreview((p) => p && { ...p, rows: p.rows.map((x) => (x.row_number === rowNumber ? { ...x, action } : x)) });
  });
  const commit = () => start(async () => {
    if (!window.confirm("Import these rows now?")) return;
    const r = await commitImportAction({ batchId: started!.batchId });
    if (!r.ok) return setError(r.error.message);
    setResult(r.data);
  });
  const download = () => start(async () => {
    const r = await errorReportAction({ batchId: started!.batchId });
    if (!r.ok) return setError(r.error.message);
    const url = URL.createObjectURL(new Blob([r.data.csv], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: r.data.fileName });
    a.click(); URL.revokeObjectURL(url);
  });

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <Card>
        <h2 className="mb-3 font-display text-lg font-semibold">1. Upload</h2>
        <form action={upload} className="grid gap-3 md:grid-cols-3">
          <Field label="File (.csv or .xlsx)" htmlFor="file"><Input id="file" name="file" type="file" accept=".csv,.xlsx" required /></Field>
          <Field label="Source for every row" htmlFor="source" hint="Kept as each lead's original source.">
            <Select id="source" name="source" defaultValue="import">{sources.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select>
          </Field>
          <div className="flex items-end"><Button type="submit" disabled={pending}>{pending && !started ? "Reading…" : "Upload"}</Button></div>
        </form>
        {started && <p className="mt-2 text-sm text-muted">{started.totalRows} data rows found.{started.fileStored ? " Original file stored privately." : " Original file could not be stored (Storage unavailable); the rows are staged."}</p>}
      </Card>

      {started && (
        <Card>
          <h2 className="mb-3 font-display text-lg font-semibold">2. Map columns</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {IMPORT_FIELDS.map((f) => (
              <Field key={f.key} label={f.label} htmlFor={`m-${f.key}`}>
                <Select id={`m-${f.key}`} value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}>
                  <option value="">Not in file</option>
                  {started.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </Select>
              </Field>
            ))}
          </div>
          <div className="mt-3 overflow-x-auto text-xs">
            <p className="mb-1 text-muted">First rows of the file:</p>
            <table className="w-full"><thead><tr>{started.headers.map((h) => <th key={h} className="border-b border-line px-2 py-1 text-left">{h}</th>)}</tr></thead>
              <tbody>{started.sample.map((r, i) => <tr key={i}>{started.headers.map((h) => <td key={h} className="px-2 py-1">{r[h]}</td>)}</tr>)}</tbody></table>
          </div>
          <Button className="mt-3" onClick={runPreview} disabled={pending}>Validate and preview</Button>
        </Card>
      )}

      {preview && !result && (
        <Card>
          <h2 className="mb-2 font-display text-lg font-semibold">3. Preview and duplicates</h2>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <Badge tone="good">{preview.ready} ready</Badge><Badge tone="warn">{preview.duplicates} possible duplicates (skipped unless you choose)</Badge><Badge tone="bad">{preview.errors} with errors</Badge>
          </div>
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-white text-left text-muted"><tr><th className="py-1">Row</th><th>Data</th><th>Checks</th><th>Action</th></tr></thead>
              <tbody>
                {preview.rows.filter((r) => r.action !== "create" || r.errors.length).map((r) => (
                  <tr key={r.row_number} className="border-t border-line align-top">
                    <td className="py-1">{r.row_number}</td>
                    <td className="max-w-xs truncate">{Object.values(r.raw).filter(Boolean).join(" · ")}</td>
                    <td>{r.errors.map((e) => <div key={e}>{e}</div>)}{r.duplicate_lead_ids.map((d) => <div key={d}><a className="underline" target="_blank" href={`/leads/${d}`} rel="noreferrer">matches existing lead</a></div>)}</td>
                    <td>
                      <Select value={r.action} onChange={(e) => setAction(r.row_number, e.target.value as "create" | "update" | "skip")} className="min-h-8 py-1 text-xs" disabled={r.errors.some((e) => !e.startsWith("warning:"))}>
                        <option value="skip">Skip</option><option value="create">Create new lead</option>
                        {r.duplicate_lead_ids.length === 1 && <option value="update">Fill blanks on existing</option>}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.rows.length < preview.total && <p className="mt-2 text-xs text-muted">Showing the first {preview.rows.length} rows; every row is validated and imported.</p>}
          </div>
          <div className="mt-3 flex gap-2"><Button onClick={commit} disabled={pending}>Confirm import</Button><Button variant="secondary" onClick={download} disabled={pending}>Download report</Button></div>
        </Card>
      )}

      {result && (
        <Card>
          <Alert tone="success">Import finished: {result.created} created, {result.updated} updated, {result.skipped} skipped, {result.errors} with errors.</Alert>
          <div className="mt-3 flex gap-2"><Button variant="secondary" onClick={download}>Download error report</Button><Link className="inline-flex items-center px-3 text-sm underline" href="/leads?source=import">View imported leads</Link></div>
        </Card>
      )}
    </div>
  );
}
