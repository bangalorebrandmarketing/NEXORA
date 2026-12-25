import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb } from "./harness";

afterAll(() => pool.end());

/** Release gate: database-wide security invariants that every future migration must keep. */
describe("security invariants", () => {
  it("every public table has row-level security", async () => {
    await withDb(async (db) => {
      const r = await db.q<{ relname: string }>(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`);
      expect(r.map((x) => x.relname)).toEqual([]);
    });
  });

  it("every SECURITY DEFINER function pins its search_path", async () => {
    await withDb(async (db) => {
      const r = await db.q<{ f: string }>(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname in ('public', 'app') and p.prosecdef
          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
      expect(r.map((x) => x.f)).toEqual([]);
    });
  });

  it("anonymous callers cannot reach helper functions, RPCs or rows", async () => {
    await withDb(async (db) => {
      expect((await db.one<{ u: boolean }>(`select has_schema_privilege('anon', 'app', 'usage') u`)).u).toBe(false);
      const fns = await db.q<{ f: string }>(`select p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`);
      // my_permissions() returns the caller's own permissions: nothing for anon.
      expect(fns.map((x) => x.f)).toEqual(["my_permissions"]);
      await db.q(`insert into public.leads (contact_name, original_source, priority) values ('Visible to staff only', 'manual', 5)`);
      await db.q(`insert into public.clients (display_name) values ('Private client')`);
      // Tables anon holds SELECT on (Supabase default grants) must still return nothing under RLS.
      const tables = await db.q<{ t: string }>(`select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'select')`);
      await db.as(null, async () => {
        for (const { t } of tables) expect([t, (await db.q(`select 1 from public.${t} limit 1`)).length]).toEqual([t, 0]);
      });
    });
  });
});
