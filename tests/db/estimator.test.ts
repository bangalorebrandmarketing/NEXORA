import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { pool, withDb, type Db } from "./harness";

afterAll(() => pool.end());

const lines = (block = randomUUID()) => JSON.stringify([
  { block_id: block, block_title: "Website", kind: "base", label: "Setup", quantity: 1, hours_per_unit: 16, price_per_unit: 12000, billing: "one_time" },
  { block_id: block, block_title: "Website", kind: "driver", label: "Pages", unit: "page", quantity: 5, hours_per_unit: 5, price_per_unit: 3500, billing: "one_time" },
  { block_id: block, block_title: "Website", kind: "addon", label: "Maintenance", unit: "month", quantity: 1, hours_per_unit: 4, price_per_unit: 3000, billing: "monthly" },
  { block_id: block, block_title: "Website", kind: "custom", label: "Route map", quantity: 1, hours_per_unit: 2, price_per_unit: 1500, billing: "one_time", complimentary: true },
]);

async function draftQuote(db: Db, bd: string, admin: string) {
  const lead = (await db.one<{ id: string }>(`insert into public.leads (contact_name, company_name, original_source, priority, owner_id) values ('Ravi', 'Ravi Infra', 'referral', 1, $1) returning id`, [bd])).id;
  await db.as(bd, () => db.q(`select public.submit_qualification_review($1, 'approved', $2::jsonb)`, [lead, JSON.stringify({ business_fit: true, specific_requirement: true, budget: true, decision_authority: true, timeline: true, genuine_intent: true, next_step: true })]));
  const opp = (await db.as(bd, () => db.one<{ id: string }>(`insert into public.opportunities (lead_id, title, owner_id) values ($1, 'Website', $2) returning id`, [lead, bd]))).id;
  const brd = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.new_brd_version($1) as id`, [opp])).id);
  await db.as(bd, () => db.q(`update public.brd_versions set content = '{"objectives":"Leads"}', status = 'submitted' where id = $1`, [brd]));
  await db.as(admin, () => db.q(`select public.decide_brd($1, true)`, [brd]));
  const q = (await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id) values ($1, $2) returning id`, [opp, brd]))).id;
  return { lead, q };
}

describe("estimator", () => {
  it("ships a draft rate card with 18% GST; only services.write edits it", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const admin = await db.createUser("admin");
      const emp = await db.createUser("employee");
      await db.as(bd, async () => {
        expect((await db.one<{ rates_confirmed: boolean }>(`select rates_confirmed from public.estimator_settings`)).rates_confirmed).toBe(false);
        expect((await db.q(`select 1 from public.estimator_services`)).length).toBeGreaterThanOrEqual(12);
        expect(await db.fails(`insert into public.estimator_services (code, name, category) values ('x-svc', 'X', 'Y')`)).toMatch(/row-level security/);
        await db.q(`update public.estimator_settings set hourly_rate = 1`);
      });
      expect((await db.one<{ hourly_rate: string }>(`select hourly_rate::text from public.estimator_settings`)).hourly_rate).toBe("750.00");
      expect((await db.one<{ rate: string }>(`select t.rate::text rate from public.estimator_settings s join public.tax_rules t on t.id = s.tax_rule_id`)).rate).toBe("18.00");
      await db.as(emp, async () => { expect((await db.q(`select 1 from public.estimator_services`)).length).toBe(0); });
      await db.as(admin, async () => {
        await db.q(`update public.estimator_drivers set price_per_unit = 4000 where label = 'Pages'`);
        await db.q(`update public.estimator_settings set rates_confirmed = true`);
      });
    });
  });

  it("computes totals in the database, keeps estimates private to their author, and refuses hand-set totals", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const other = await db.createUser("business_development");
      const emp = await db.createUser("employee");
      const est = await db.as(bd, async () => {
        const e = await db.one<{ id: string; number: string; tax_percent: string; status: string }>(`insert into public.estimates (title, prepared_for, status) values ('Estimate', 'Ravi Infra', 'converted') returning id, number, tax_percent::text, status`);
        expect(e.number).toMatch(/^EST-\d{4}-\d{4}$/);
        expect(e.tax_percent).toBe("18.00");
        expect(e.status).toBe("draft");
        await db.q(`select public.save_estimate_lines($1, $2::jsonb, 4500)`, [e.id, lines()]);
        const t = await db.one<Record<string, string>>(`select one_time_hours::text oh, one_time_subtotal::text os, one_time_tax::text ot, one_time_total::text tt, monthly_hours::text mh, monthly_total::text mt from public.estimates where id = $1`, [e.id]);
        expect(t).toEqual({ oh: "43.00", os: "29500.00", ot: "4500.00", tt: "29500.00", mh: "4.00", mt: "3540.00" });
        expect(await db.fails(`update public.estimates set one_time_total = 1 where id = '${e.id}'`)).toMatch(/totals are calculated/);
        expect(await db.fails(`update public.estimates set status = 'converted' where id = '${e.id}'`)).toMatch(/not allowed/);
        // Removing the tax recalculates.
        await db.q(`update public.estimates set tax_percent = null where id = $1`, [e.id]);
        expect((await db.one<{ t: string }>(`select one_time_total::text t from public.estimates where id = $1`, [e.id])).t).toBe("25000.00");
        return e.id;
      });
      await db.as(other, async () => {
        expect((await db.q(`select 1 from public.estimates where id = $1`, [est])).length).toBe(0);
        expect((await db.q(`select 1 from public.estimate_lines where estimate_id = $1`, [est])).length).toBe(0);
        expect(await db.fails(`select public.save_estimate_lines('${est}', '[]'::jsonb, 0)`)).toMatch(/not found|not allowed/i);
      });
      await db.as(emp, async () => {
        expect(await db.fails(`insert into public.estimates (title, prepared_for) values ('x', 'y')`)).toMatch(/row-level security/);
      });
    });
  });

  it("copies an estimate into a draft quotation once, with hours as the internal estimate, then freezes it", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const admin = await db.createUser("admin");
      const { lead, q } = await draftQuote(db, bd, admin);
      await db.as(bd, async () => {
        const e = (await db.one<{ id: string }>(`insert into public.estimates (title, prepared_for, lead_id) values ('Estimate', 'Ravi Infra', $1) returning id`, [lead])).id;
        expect(await db.fails(`select public.copy_estimate_to_quotation('${e}', '${q}')`)).toMatch(/no lines/);
        await db.q(`select public.save_estimate_lines($1, $2::jsonb, 0)`, [e, lines()]);
        expect((await db.one<{ n: number }>(`select public.copy_estimate_to_quotation($1, $2) n`, [e, q])).n).toBe(4);
        const quote = await db.one<{ subtotal: string; tax_percent: string; tax_amount: string }>(`select subtotal::text, tax_percent::text, tax_amount::text from public.quotations where id = $1`, [q]);
        expect(quote).toEqual({ subtotal: "32500.00", tax_percent: "18.00", tax_amount: "5850.00" });
        expect(await db.fails(`select public.copy_estimate_to_quotation('${e}', '${q}')`)).toMatch(/already closed/);
        expect(await db.fails(`select public.save_estimate_lines('${e}', '[]'::jsonb, 0)`)).toMatch(/closed/);
        expect((await db.one<{ status: string; quotation_id: string }>(`select status, quotation_id from public.estimates where id = $1`, [e]))).toEqual({ status: "converted", quotation_id: q });
      });
      const hours = await db.one<{ h: string }>(`select sum(c.est_hours)::text h from public.quotation_item_costs c join public.quotation_items i on i.id = c.item_id where i.quotation_id = $1`, [q]);
      expect(hours.h).toBe("47.00");
    });
  });
});
