import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb } from "./harness";

afterAll(() => pool.end());

const EXPOSED_TABLES_SQL = `
  select c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r'`;

describe("foundation security", () => {
  it("enables RLS on every table in the exposed public schema", async () => {
    await withDb(async (db) => {
      const rows = await db.q<{ relname: string; relrowsecurity: boolean }>(EXPOSED_TABLES_SQL);
      expect(rows.length).toBeGreaterThan(10);
      const off = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
      expect(off).toEqual([]);
    });
  });

  it("anonymous callers read nothing", async () => {
    await withDb(async (db) => {
      await db.createUser("super_admin");
      await db.q(`insert into public.leads (contact_name, original_source, priority) values ('A', 'manual', 5)`);
      const counts = await db.as(null, () =>
        db.q<{ n: string }>(`select (select count(*) from public.profiles) + (select count(*) from public.leads)
          + (select count(*) from public.audit_logs) + (select count(*) from public.clients) as n`),
      );
      expect(Number(counts[0].n)).toBe(0);
    });
  });

  it("creates an active profile and role from an invitation, and a deactivated one without", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const p = await db.one<{ status: string; user_type: string }>(`select status, user_type from public.profiles where id = $1`, [bd]);
      expect(p).toEqual({ status: "active", user_type: "staff" });
      const roles = await db.q(`select role from public.user_roles where user_id = $1`, [bd]);
      expect(roles).toEqual([{ role: "business_development" }]);

      const stranger = (await db.one<{ id: string }>(
        `insert into auth.users (email) values ('stranger@example.test') returning id`)).id;
      const sp = await db.one<{ status: string }>(`select status from public.profiles where id = $1`, [stranger]);
      expect(sp.status).toBe("deactivated");
      expect(await db.q(`select 1 from public.user_roles where user_id = $1`, [stranger])).toEqual([]);
      const perms = await db.as(stranger, () => db.q(`select * from public.my_permissions()`));
      expect(perms).toEqual([]);
    });
  });

  it("a user cannot change their own status, type or roles", async () => {
    await withDb(async (db) => {
      const emp = await db.createUser("employee");
      await db.as(emp, async () => {
        await db.q(`update public.profiles set full_name = 'New Name' where id = $1`, [emp]);
        expect(await db.fails(`update public.profiles set status = 'suspended' where id = '${emp}'`)).toMatch(/not allowed/);
        expect(await db.fails(`insert into public.user_roles (user_id, role) values ('${emp}', 'admin')`)).toMatch(/row-level security/);
      });
      const r = await db.one<{ full_name: string }>(`select full_name from public.profiles where id = $1`, [emp]);
      expect(r.full_name).toBe("New Name");
    });
  });

  it("only a super admin grants super admin, and the last one cannot be removed", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const admin = await db.createUser("admin");
      const emp = await db.createUser("employee");
      await db.as(admin, async () => {
        // admins do not hold roles.manage by default
        expect(await db.fails(`insert into public.user_roles (user_id, role) values ('${emp}', 'finance')`)).toMatch(/row-level security/);
      });
      await db.as(sa, async () => {
        await db.q(`insert into public.user_roles (user_id, role) values ($1, 'finance')`, [emp]);
        expect(await db.fails(`delete from public.user_roles where user_id = '${sa}' and role = 'super_admin'`)).toMatch(/last super admin/);
      });
      const audit = await db.q(`select action, entity_type from public.audit_logs where entity_type = 'user_roles' and summary->'values'->>'role' = 'finance'`);
      expect(audit.length).toBe(1);
    });
  });

  it("suspended users lose every permission immediately", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const bd = await db.createUser("business_development");
      await db.q(`insert into public.leads (contact_name, original_source, priority) values ('Lead', 'manual', 5)`);
      expect((await db.as(bd, () => db.q(`select id from public.leads`))).length).toBe(1);
      await db.as(sa, () => db.q(`update public.profiles set status = 'suspended' where id = $1`, [bd]));
      expect(await db.as(bd, () => db.q(`select id from public.leads`))).toEqual([]);
    });
  });

  it("audit log is append-only and readable only with audit.read", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const bd = await db.createUser("business_development");
      await db.q(`select app.log_audit('test', 'x', '1', '{}')`);
      expect((await db.as(bd, () => db.q(`select * from public.audit_logs`)))).toEqual([]);
      const n = await db.as(sa, () => db.q(`select * from public.audit_logs`));
      expect(n.length).toBeGreaterThan(0);
      await db.as(sa, async () => {
        expect(await db.fails(`update public.audit_logs set action = 'tampered'`)).toMatch(/permission denied/);
        expect(await db.fails(`delete from public.audit_logs`)).toMatch(/permission denied/);
        expect(await db.fails(`insert into public.audit_logs (action, entity_type) values ('fake', 'x')`)).toMatch(/row-level security/);
      });
    });
  });

  it("client users see only their own client record", async () => {
    await withDb(async (db) => {
      const c1 = await db.createClient("Client One");
      const c2 = await db.createClient("Client Two");
      const portal = await db.createUser("client", { clientId: c1 });
      const rows = await db.as(portal, () => db.q<{ id: string }>(`select id from public.clients`));
      expect(rows.map((r) => r.id)).toEqual([c1]);
      expect(rows.map((r) => r.id)).not.toContain(c2);
      expect(await db.as(portal, () => db.q(`select id from public.leads`))).toEqual([]);
    });
  });
});
