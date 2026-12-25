import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb } from "./harness";

afterAll(() => pool.end());

describe("private storage and documents", () => {
  it("has no public buckets", async () => {
    await withDb(async (db) => {
      expect(await db.q(`select id from storage.buckets where public`)).toEqual([]);
    });
  });

  it("staff can read a client's files only when they can read that client", async () => {
    await withDb(async (db) => {
      const pm = await db.createUser("project_manager");
      const other = await db.createUser("project_manager");
      const c = await db.createClient("Acme", pm);
      await db.q(`insert into storage.objects (bucket_id, name) values ('client-documents', $1)`, [`clients/${c}/01_client_details/gst.pdf`]);
      expect((await db.as(pm, () => db.q(`select name from storage.objects`))).length).toBe(1);
      expect(await db.as(other, () => db.q(`select name from storage.objects`))).toEqual([]);
      await db.as(other, async () => {
        expect(await db.fails(`insert into storage.objects (bucket_id, name) values ('client-documents', 'clients/${c}/06_client_assets/x.png')`)).toMatch(/row-level security/);
      });
    });
  });

  it("client-portal users never read buckets directly, only approved client-visible document records", async () => {
    await withDb(async (db) => {
      const c = await db.createClient("Portal Co");
      const portal = await db.createUser("client", { clientId: c });
      await db.q(`insert into storage.objects (bucket_id, name) values ('deliverables', $1)`, [`clients/${c}/10_final_deliverables/logo.zip`]);
      expect(await db.as(portal, () => db.q(`select name from storage.objects`))).toEqual([]);
      await db.q(`insert into public.documents (title, category, client_id, status, confidentiality) values
        ('Final logo', 'final_deliverable', $1, 'final', 'client_visible'),
        ('Internal costing', 'project_planning', $1, 'final', 'internal'),
        ('Draft logo', 'final_deliverable', $1, 'draft', 'client_visible')`, [c]);
      const visible = await db.as(portal, () => db.q<{ title: string }>(`select title from public.documents`));
      expect(visible.map((v) => v.title)).toEqual(["Final logo"]);
    });
  });

  it("document versions are immutable and audited", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const doc = (await db.one<{ id: string }>(`insert into public.documents (title, category) values ('Profile', 'company_profile') returning id`)).id;
      await db.as(sa, () => db.q(`insert into public.document_versions (document_id, version_no, bucket, object_path, file_name, mime_type, size_bytes, uploaded_by)
        values ($1, 1, 'company-documents', 'profile/v1.pdf', 'profile.pdf', 'application/pdf', 1024, $2)`, [doc, sa]));
      expect((await db.one(`select current_version_no from public.documents where id = $1`, [doc])).current_version_no).toBe(1);
      expect(await db.fails(`update public.document_versions set file_name = 'x' where document_id = '${doc}'`)).toMatch(/immutable/);
      expect(await db.fails(`delete from public.document_versions where document_id = '${doc}'`)).toMatch(/immutable/);
      expect((await db.q(`select 1 from public.audit_logs where action = 'document_version_added' and entity_id = $1`, [doc])).length).toBe(1);
    });
  });

  it("invoices are hidden from staff without finance.read", async () => {
    await withDb(async (db) => {
      const pm = await db.createUser("project_manager");
      const fin = await db.createUser("finance");
      const c = await db.createClient("Billable", pm);
      await db.q(`insert into public.documents (title, category, client_id) values ('INV-1', 'invoice', $1), ('Brief', 'project_planning', $1)`, [c]);
      const pmSees = await db.as(pm, () => db.q<{ title: string }>(`select title from public.documents`));
      expect(pmSees.map((r) => r.title)).toEqual(["Brief"]);
      expect((await db.as(fin, () => db.q(`select id from public.documents`))).length).toBe(2);
    });
  });

  it("the rate limiter allows up to the limit per window and is not callable by users", async () => {
    await withDb(async (db) => {
      const results = [];
      for (let i = 0; i < 4; i++) results.push((await db.one<{ ok: boolean }>(`select public.rate_limit_hit('t:1', 60, 3) as ok`)).ok);
      expect(results).toEqual([true, true, true, false]);
      const u = await db.createUser("admin");
      await db.as(u, async () => {
        expect(await db.fails(`select public.rate_limit_hit('t:2', 60, 3)`)).toMatch(/permission denied/);
      });
    });
  });
});
