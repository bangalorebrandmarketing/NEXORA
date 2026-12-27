"use client";
// Big-list import: many files, every sheet, or a whole folder, of any size the browser can hold.
// Files are read and ranked here in the browser (Karnataka first, then capital of 10 lakh or more, biggest first),
// repeats across files are removed, and the result is sent to the server in parts of 2,000 rows.
// Each part goes through the normal staged import: validate, skip duplicates of existing leads, create.
import Link from "next/link";
import { useRef, useState } from "react";
import Papa from "papaparse";
import { commitImportAction, previewImportAction, startBulkPartAction } from "@/app/(app)/leads/import/actions";
import {
  BULK_HEADERS, BULK_MAPPING, PRIORITY_MEANING, compareRanked, dedupeRanked, detectSourceColumns, findHeaderRow, rankRow,
  type RankedRow, type SourceKey,
} from "@/lib/import/rank";
import { Alert, Badge, Button, Card, Field, Select } from "@/components/ui";

const PART_ROWS = 2000;
const READABLE = /\.(csv|tsv|txt|xlsx)$/i;

type SheetNote = { label: string; rows: number; kept: number; note?: string };
type Ranked = { rows: RankedRow[]; duplicates: number; read: number; noContact: number; sheets: SheetNote[]; skippedFiles: string[] };
type Totals = { created: number; updated: number; skipped: number; errors: number };

function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

/** Rank one sheet given as rows of cells (header row found automatically). */
function rankMatrix(matrix: unknown[][], label: string, out: RankedRow[], notes: SheetNote[]): { read: number; noContact: number } {
  const h = findHeaderRow(matrix);
  const headers = (matrix[h] ?? []).map(cell);
  const cols = detectSourceColumns(headers.filter(Boolean));
  const data = matrix.slice(h + 1);
  if (!cols.contact_name && !cols.company_name && !cols.phone && !cols.email) {
    notes.push({ label, rows: data.length, kept: 0, note: "No name, company, phone or email column found; sheet skipped." });
    return { read: 0, noContact: 0 };
  }
  const idx = Object.fromEntries(Object.entries(cols).map(([k, name]) => [k, headers.indexOf(name!)])) as Partial<Record<SourceKey, number>>;
  let kept = 0, read = 0, noContact = 0;
  for (const row of data) {
    if (!row || !row.some((c) => cell(c))) continue;
    read++;
    const r = rankRow((k) => (idx[k] !== undefined && idx[k]! >= 0 ? cell(row[idx[k]!]) : ""), label);
    if (r) { out.push(r); kept++; } else noContact++;
  }
  notes.push({ label, rows: read, kept });
  return { read, noContact };
}

function readCsv(file: File, label: string, out: RankedRow[], notes: SheetNote[]): Promise<{ read: number; noContact: number }> {
  // Stream the file so a 100 MB CSV never sits in memory as one string; the first 15 rows decide the header row.
  return new Promise((resolve, reject) => {
    let head: unknown[][] | null = [];
    let tally = { read: 0, noContact: 0 };
    let headerRow: unknown[] = [];
    const flush = (rows: unknown[][]) => {
      const t = rankMatrix([headerRow, ...rows], label, out, notes);
      notes.pop(); // one note per file, written at the end
      tally = { read: tally.read + t.read, noContact: tally.noContact + t.noContact };
    };
    let skipped = false;
    Papa.parse<unknown[]>(file, {
      skipEmptyLines: "greedy",
      chunkSize: 4 * 1024 * 1024,
      chunk: (res) => {
        if (skipped) return;
        let rows = res.data;
        if (head) {
          head.push(...rows);
          if (head.length < 15) return;
          const h = findHeaderRow(head);
          headerRow = head[h];
          const cols = detectSourceColumns((headerRow as unknown[]).map(cell).filter(Boolean));
          if (!cols.contact_name && !cols.company_name && !cols.phone && !cols.email) skipped = true;
          rows = head.slice(h + 1);
          head = null;
          if (skipped) return;
        }
        flush(rows);
      },
      complete: () => {
        if (head) { // small file: fewer than 15 rows in all
          const h = findHeaderRow(head);
          headerRow = head[h];
          const t = rankMatrix(head, label, out, notes);
          return resolve(t);
        }
        if (skipped) notes.push({ label, rows: 0, kept: 0, note: "No name, company, phone or email column found; file skipped." });
        else notes.push({ label, rows: tally.read, kept: tally.read - tally.noContact });
        resolve(tally);
      },
      error: (e) => reject(e),
    });
  });
}

export function BulkImport({ sources }: { sources: { code: string; name: string }[] }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ranked, setRanked] = useState<Ranked | null>(null);
  const [source, setSource] = useState("import");
  const [nextPart, setNextPart] = useState(0);
  const [totals, setTotals] = useState<Totals>({ created: 0, updated: 0, skipped: 0, errors: 0 });
  const [done, setDone] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const read = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true); setError(null); setRanked(null); setDone(false); setNextPart(0); setTotals({ created: 0, updated: 0, skipped: 0, errors: 0 });
    const files = Array.from(list);
    const rows: RankedRow[] = [];
    const sheets: SheetNote[] = [];
    const skippedFiles: string[] = [];
    let readCount = 0, noContact = 0;
    try {
      for (const [i, f] of files.entries()) {
        const label = (f.webkitRelativePath || f.name).slice(-150);
        if (!READABLE.test(f.name)) { if (!f.name.startsWith(".")) skippedFiles.push(label); continue; }
        setStatus(`Reading ${i + 1} of ${files.length}: ${label} (${(f.size / 1024 / 1024).toFixed(1)} MB)… ${rows.length.toLocaleString("en-IN")} rows so far`);
        if (/\.xlsx$/i.test(f.name)) {
          const { default: readXlsxFile } = await import("read-excel-file/browser");
          setStatus(`Reading ${i + 1} of ${files.length}: ${label} (${(f.size / 1024 / 1024).toFixed(1)} MB). Big Excel files take up to a minute and the page may pause; please wait.`);
          await new Promise((r) => setTimeout(r, 50)); // let the message paint before the heavy read
          // worker: false - the library's unzip worker is a blob: script, which NEXORA's security policy blocks (it hung here).
          const all = await readXlsxFile(f, { worker: false });
          for (const s of all) {
            const t = rankMatrix(s.data as unknown[][], `${label} / ${s.sheet}`, rows, sheets);
            readCount += t.read; noContact += t.noContact;
          }
        } else {
          const t = await readCsv(f, label, rows, sheets);
          readCount += t.read; noContact += t.noContact;
        }
      }
      setStatus("Ranking and removing repeats…");
      await new Promise((r) => setTimeout(r, 0));
      rows.sort(compareRanked); // best copy of a repeated contact is kept
      const d = dedupeRanked(rows);
      setRanked({ rows: d.rows, duplicates: d.duplicates, read: readCount, noContact, sheets, skippedFiles });
      setStatus(null);
    } catch (e) {
      setError(`Could not read the files: ${(e as Error).message}. Very large Excel files can be too big for the browser; save them as CSV, or use the pandas toolkit (docs/LOCAL-DATA.md).`);
      setStatus(null);
    } finally {
      setBusy(false);
      if (filesRef.current) filesRef.current.value = "";
      if (folderRef.current) folderRef.current.value = "";
    }
  };

  const parts = ranked ? Math.ceil(ranked.rows.length / PART_ROWS) : 0;
  const counts = ranked ? ([1, 2, 3, 4] as const).map((p) => ranked.rows.filter((r) => r.priority === p).length) : [];

  const run = async () => {
    if (!ranked) return;
    if (nextPart === 0 && !window.confirm(`Import ${ranked.rows.length.toLocaleString("en-IN")} leads in ${parts} part(s), highest priority first? Rows that match an existing lead are skipped.`)) return;
    setBusy(true); setError(null);
    let t = totals;
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    for (let p = nextPart; p < parts; p++) {
      setStatus(`Importing part ${p + 1} of ${parts}…`);
      const slice = ranked.rows.slice(p * PART_ROWS, (p + 1) * PART_ROWS).map((r) => r.cells);
      const label = `Bulk import ${stamp} part ${p + 1} of ${parts}`;
      try {
        const s = await startBulkPartAction({ label, source, rows: slice });
        if (!s.ok) throw new Error(s.error.message);
        const pv = await previewImportAction({ batchId: s.data.batchId, mapping: BULK_MAPPING });
        if (!pv.ok) throw new Error(pv.error.message);
        const c = await commitImportAction({ batchId: s.data.batchId });
        if (!c.ok) throw new Error(c.error.message);
        t = { created: t.created + c.data.created, updated: t.updated + c.data.updated, skipped: t.skipped + c.data.skipped, errors: t.errors + c.data.errors };
        setTotals(t);
        setNextPart(p + 1);
      } catch (e) {
        setError(`Part ${p + 1} stopped: ${(e as Error).message || "the server did not answer"}. Parts before it are imported. Press Continue to retry from part ${p + 1}; check Recent imports first in case it finished.`);
        setBusy(false); setStatus(null);
        return;
      }
    }
    setBusy(false); setStatus(null); setDone(true);
  };

  const downloadRanked = () => {
    if (!ranked) return;
    const csv = Papa.unparse({ fields: [...BULK_HEADERS], data: ranked.rows.map((r) => r.cells) });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: "nexora-ranked-leads.csv" }).click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <Card>
        <h2 className="mb-1 font-display text-lg font-semibold">Big lists: many files, every sheet, or a whole folder</h2>
        <p className="mb-3 text-sm text-muted">CSV or Excel (.xlsx), any number of files, 100 MB and more. Every sheet of an Excel file is read. Columns are found automatically (name, company, phone, email, city, state, address, PIN, paid-up or authorised capital). Old .xls files: save them as .xlsx or CSV first.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Source for every row" htmlFor="bulk-source">
            <Select id="bulk-source" value={source} onChange={(e) => setSource(e.target.value)} disabled={busy}>{sources.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</Select>
          </Field>
          <Field label="Choose files" htmlFor="bulk-files">
            <input ref={filesRef} id="bulk-files" type="file" multiple accept=".csv,.tsv,.txt,.xlsx" disabled={busy} onChange={(e) => read(e.target.files)} className="block w-full text-sm" />
          </Field>
          <Field label="Or choose a folder" htmlFor="bulk-folder">
            <input ref={folderRef} id="bulk-folder" type="file" disabled={busy} onChange={(e) => read(e.target.files)} className="block w-full text-sm"
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
          </Field>
        </div>
        {status && <p className="mt-3 text-sm" role="status">{status}</p>}
      </Card>

      {ranked && (
        <Card>
          <h2 className="mb-2 font-display text-lg font-semibold">Ranked and ready</h2>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <Badge tone="good">{ranked.rows.length.toLocaleString("en-IN")} leads to import</Badge>
            <Badge tone="warn">{ranked.duplicates.toLocaleString("en-IN")} repeats removed</Badge>
            <Badge tone="bad">{ranked.noContact.toLocaleString("en-IN")} rows without name, company, phone or email</Badge>
          </div>
          <table className="mb-3 w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-1">Priority</th><th>Meaning</th><th>Leads</th></tr></thead>
            <tbody>{([1, 2, 3, 4] as const).map((p, i) => (
              <tr key={p} className="border-t border-line"><td className="py-1">{p}</td><td>{PRIORITY_MEANING[p]}</td><td>{counts[i].toLocaleString("en-IN")}</td></tr>
            ))}</tbody>
          </table>
          <p className="mb-3 text-xs text-muted">Inside each priority, the biggest capital comes first. Nothing is qualified or messaged; leads land as new, for the team to work.</p>
          <details className="mb-3 text-xs">
            <summary className="cursor-pointer">Files and sheets read ({ranked.sheets.length}){ranked.skippedFiles.length ? `, ${ranked.skippedFiles.length} file(s) not readable` : ""}</summary>
            <ul className="mt-1 space-y-0.5">
              {ranked.sheets.map((s) => <li key={s.label}>{s.label}: {s.rows.toLocaleString("en-IN")} rows, {s.kept.toLocaleString("en-IN")} usable{s.note ? `. ${s.note}` : ""}</li>)}
              {ranked.skippedFiles.map((f) => <li key={f}>{f}: not a CSV or .xlsx file, skipped</li>)}
            </ul>
          </details>
          {!done && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={run} disabled={busy || ranked.rows.length === 0}>{nextPart === 0 ? `Import all in ${parts} part(s)` : `Continue from part ${nextPart + 1}`}</Button>
              <Button variant="secondary" onClick={downloadRanked} disabled={busy}>Download ranked list (CSV)</Button>
              {nextPart > 0 && <span className="text-sm text-muted">{nextPart} of {parts} parts done</span>}
            </div>
          )}
          {(nextPart > 0 || done) && (
            <p className="mt-3 text-sm">So far: {totals.created.toLocaleString("en-IN")} created, {totals.skipped.toLocaleString("en-IN")} skipped as duplicates of existing leads, {totals.errors.toLocaleString("en-IN")} with errors.</p>
          )}
          {done && <Alert tone="success">All {parts} part(s) imported. <Link className="underline" href="/leads">Open leads</Link>. Each part&apos;s report is under Recent imports.</Alert>}
        </Card>
      )}
    </div>
  );
}
