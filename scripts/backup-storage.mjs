// Storage backup (independent of the database backup). Downloads every object from every private bucket
// into BACKUP_DIR/storage-<timestamp>/<bucket>/<path> and writes manifest.json with sizes and SHA-256.
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (server secret; run only on a trusted machine)
//   BACKUP_DIR (default ./backups)
// Usage: node scripts/backup-storage.mjs
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false } });
const root = path.join(process.env.BACKUP_DIR ?? "./backups", `storage-${new Date().toISOString().replace(/[:.]/g, "")}`);

async function* walk(bucket, prefix = "") {
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`${bucket}/${prefix}: ${error.message}`);
    for (const item of data) {
      const p = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) yield* walk(bucket, p); // a folder
      else yield p;
    }
    if (data.length < 1000) break;
  }
}

const { data: buckets, error } = await sb.storage.listBuckets();
if (error) { console.error(error.message); process.exit(1); }
const manifest = { created_at: new Date().toISOString(), source: new URL(url).host, objects: [] };
for (const b of buckets) {
  for await (const p of walk(b.id)) {
    const { data, error: e } = await sb.storage.from(b.id).download(p);
    if (e) throw new Error(`${b.id}/${p}: ${e.message}`);
    const bytes = Buffer.from(await data.arrayBuffer());
    const file = path.join(root, b.id, p);
    if (!path.resolve(file).startsWith(path.resolve(root) + path.sep)) throw new Error(`unsafe object path ${p}`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    manifest.objects.push({ bucket: b.id, path: p, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
}
await mkdir(root, { recursive: true });
await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`storage backup: ${manifest.objects.length} objects from ${buckets.length} buckets in ${root}`);
