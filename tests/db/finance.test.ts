import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";
import { signedAgreement } from "./fixtures";

afterAll(() => pool.end());

/** Active retainer from the accepted quotation (one monthly SMM line at 40,000), billing details filled. */
async function activeRetainer(db: Db) {
  const s = await signedAgreement(db);
  const { admin, client, agreement, q } = s;
  await db.q(`update public.clients set legal_name = 'Asha Bakes Pvt Ltd', billing_address = '12 MG Road, Bengaluru' where id = $1`, [client]);
  const e = (await db.as(admin, () => db.one<{ id: string }>(
    `insert into public.engagements (client_id, quotation_id, type, title, start_date, original_end_date, period_frequency, unused_policy, payment_condition, created_by)
     values ($1, $2, 'retainer', 'SMM retainer', '2027-01-01', '2027-03-31', 'monthly', 'expire', 'Advance before start', $3) returning id`, [client, q, admin]))).id;
  await db.as(admin, async () => {
    await db.q(`insert into public.engagement_commitments (engagement_id, name, kind, quantity) values ($1, 'Social post', 'digital_content', 12)`, [e]);
    await db.q(`update public.engagements set status = 'commercial_review' where id = $1`, [e]);
    await db.q(`select public.mark_engagement_signed($1, $2)`, [e, agreement]);
    await db.q(`select public.confirm_payment_condition($1, 'UTR advance received')`, [e]);
    await db.q(`select public.activate_engagement($1)`, [e]);
  });
  const fin = await db.createUser("finance");
  const periods = await db.q<{ id: string }>(`select id from public.retainer_periods where engagement_id = $1 order by seq`, [e]);
  return { ...s, e, fin, periods };
}

describe("finance", () => {
  it("drafts an invoice from the accepted quotation, issues it once with a number, then it is immutable", async () => {
    await withDb(async (db) => {
      const { admin, client, e, fin, periods } = await activeRetainer(db);
      const inv = await db.as(fin, async () => {
        expect(await db.fails(`select public.create_invoice_draft('${e}')`)).toMatch(/choose the retainer period/);
        const id = (await db.one<{ id: string }>(`select public.create_invoice_draft($1, $2) id`, [e, periods[0].id])).id;
        expect(await db.fails(`select public.create_invoice_draft('${e}', '${periods[0].id}')`)).toMatch(/invoices_one_per_period/);
        const lines = await db.q<{ description: string; amount: string }>(`select description, amount from public.invoice_items where invoice_id = $1`, [id]);
        expect(lines).toHaveLength(1);
        expect(lines[0].amount).toBe("40000.00");
        expect(lines[0].description).toMatch(/^SMM \(01 Jan 2027/);
        expect(await db.fails(`update public.invoices set total = 1 where id = '${id}'`)).toMatch(/calculated from the lines/);
        expect(await db.fails(`update public.invoices set status = 'issued' where id = '${id}'`)).toMatch(/Issue invoice/);
        return id;
      });
      // Tax comes only from a rule BBM configures; charging tax needs BBM's registration on file.
      const rule = await db.as(admin, async () => (await db.one<{ id: string }>(`insert into public.tax_rules (name, rate) values ('Rate as advised', 18) returning id`)).id);
      await db.as(fin, async () => {
        await db.q(`insert into public.invoice_taxes (invoice_id, tax_rule_id) values ($1, $2)`, [inv, rule]);
        const t = await db.one<{ subtotal: string; tax_total: string; total: string }>(`select subtotal, tax_total, total from public.invoices where id = $1`, [inv]);
        expect(t).toEqual({ subtotal: "40000.00", tax_total: "7200.00", total: "47200.00" });
        expect(await db.fails(`select public.issue_invoice('${inv}', '2027-01-01', '2027-01-15')`)).toMatch(/tax registration/);
      });
      await db.as(admin, () => db.q(`update public.org_profile set tax_id_label = 'GSTIN', tax_id = '29ABCDE1234F1Z5'`));
      await db.as(admin, () => db.q(`update public.clients set po_required = true where id = $1`, [client]));
      await db.as(fin, async () => {
        expect(await db.fails(`select public.issue_invoice('${inv}', '2027-01-01', '2027-01-15')`)).toMatch(/purchase order/);
        await db.q(`update public.invoices set po_number = 'PO-77' where id = $1`, [inv]);
        const no = (await db.one<{ n: string }>(`select public.issue_invoice($1, '2027-01-01', '2027-01-15') n`, [inv])).n;
        expect(no).toBe("BBM/26-27/0001");
        const snap = await db.one<{ s: { buyer: { legal_name: string }; seller: { tax_id: string } } }>(`select billing_snapshot s from public.invoices where id = $1`, [inv]);
        expect(snap.s.buyer.legal_name).toBe("Asha Bakes Pvt Ltd");
        expect(snap.s.seller.tax_id).toBe("29ABCDE1234F1Z5");
        expect(await db.fails(`update public.invoices set notes = 'x' where id = '${inv}'`)).toMatch(/credit note/);
        expect(await db.fails(`update public.invoice_items set unit_price = 1 where invoice_id = '${inv}'`)).toMatch(/credit note/);
        expect(await db.fails(`delete from public.invoices where id = '${inv}'`)).toMatch(/only draft/);
      });
      // Admin can read but not write finance.
      await db.as(admin, async () => { expect(await db.fails(`select public.create_invoice_draft('${e}', '${periods[1].id}')`)).toMatch(/not allowed/); });
    });
  });

  it("payments come from evidence, allocate partially, and only reconcilers record them; clients see their own issued invoices", async () => {
    await withDb(async (db) => {
      const { bd, client, e, fin, periods } = await activeRetainer(db);
      const inv = await db.as(fin, async () => {
        const id = (await db.one<{ id: string }>(`select public.create_invoice_draft($1, $2) id`, [e, periods[0].id])).id;
        await db.q(`select public.issue_invoice($1, '2026-12-01', '2026-12-15')`, [id]);
        return id;
      });
      await db.as(bd, async () => {
        expect(await db.fails(`select public.record_payment('${client}', '2026-12-05', 100, 'upi', 'UTR1', 'Bank line', '[]')`)).toMatch(/not allowed/);
        expect((await db.q(`select 1 from public.invoices`)).length).toBe(0);
      });
      await db.as(fin, async () => {
        expect(await db.fails(`select public.record_payment('${client}', '2026-12-05', 100, 'upi', 'UTR1', '', '[]')`)).toMatch(/evidence/);
        const alloc = (amt: number) => JSON.stringify([{ invoice_id: inv, amount: amt }]);
        expect(await db.fails(`select public.record_payment('${client}', '2026-12-05', 50000, 'upi', 'UTR1', 'Bank line 5 Jan', '${alloc(50000)}')`)).toMatch(/more than its balance/);
        const p1 = (await db.one<{ id: string }>(`select public.record_payment($1, '2026-12-05', 15000, 'bank_transfer', 'UTR-AAA', 'Statement line 5 Jan', $2) id`, [client, alloc(15000)])).id;
        let i = await db.one<{ status: string; balance: string }>(`select status, balance from public.invoices where id = $1`, [inv]);
        expect(i).toEqual({ status: "partially_paid", balance: "25000.00" });
        // No update policy exists for payments (and a trigger blocks even the service role): the update changes nothing.
        await db.q(`update public.payments set amount = 1 where id = $1`, [p1]);
        expect((await db.one<{ amount: string }>(`select amount from public.payments where id = $1`, [p1])).amount).toBe("15000.00");
        expect(await db.fails(`select public.void_invoice('${inv}', 'Wrong client')`)).toMatch(/credit note instead/);
        await db.q(`select public.issue_credit_note($1, 5000, 'Agreed goodwill adjustment')`, [inv]);
        const p2 = (await db.one<{ id: string }>(`select public.record_payment($1, '2026-12-10', 25000, 'upi', 'UTR-BBB', 'UPI credit 10 Jan', '[]') id`, [client])).id;
        expect(await db.fails(`select public.allocate_payment('${p2}', '${inv}', 25000)`)).toMatch(/more than the invoice balance/);
        await db.q(`select public.allocate_payment($1, $2, 20000)`, [p2, inv]);
        i = await db.one<{ status: string; balance: string }>(`select status, balance from public.invoices where id = $1`, [inv]);
        expect(i).toEqual({ status: "paid", balance: "0.00" });
        const receipt = await db.one<{ r: string }>(`select receipt_number r from public.payments where id = $1`, [p1]);
        expect(receipt.r).toMatch(/^BBM-R-\d{4}-\d{4}$/);
      });
      const portal = await db.createUser("client", { clientId: client });
      await db.as(portal, async () => {
        expect((await db.q(`select 1 from public.invoices`)).length).toBe(1);
        expect((await db.q(`select 1 from public.payments`)).length).toBe(2);
        expect((await db.q(`select 1 from public.expenses`)).length).toBe(0);
      });
    });
  });

  it("separates direct cost and contribution, pays contractors against payable hours, and keeps it restricted", async () => {
    await withDb(async (db) => {
      const { admin, e, fin, periods } = await activeRetainer(db);
      await db.as(fin, async () => {
        const id = (await db.one<{ id: string }>(`select public.create_invoice_draft($1, $2) id`, [e, periods[0].id])).id;
        await db.q(`select public.issue_invoice($1, '2027-01-01', '2027-01-15')`, [id]);
        await db.q(`insert into public.expenses (spent_on, category, vendor, amount, engagement_id) values ('2027-01-03', 'media_spend', 'Meta', 3000, $1)`, [e]);
        await db.q(`insert into public.expenses (spent_on, category, vendor, amount) values ('2027-01-03', 'office', 'Rent', 20000)`);
      });
      // A contractor logs 4 approved hours at 500/hour on this engagement.
      const user = await db.createUser("employee");
      const m = (await db.as(admin, () => db.one<{ id: string }>(`insert into public.manpower (profile_id, full_name, kind) values ($1, 'Con', 'contract') returning id`, [user]))).id;
      await db.as(admin, () => db.q(`insert into public.manpower_costs (manpower_id, hourly_rate) values ($1, 500)`, [m]));
      const task = (await db.as(admin, () => db.one<{ id: string }>(`insert into public.tasks (engagement_id, title, assignee_id, created_by) values ($1, 'Edit reel', $2, $3) returning id`, [e, m, admin]))).id;
      const entry = await db.as(user, async () => {
        const id = (await db.one<{ id: string }>(`insert into public.timesheet_entries (manpower_id, work_date, hours, category, task_id) values ($1, '2026-12-04', 4, 'client_delivery', $2) returning id`, [m, task])).id;
        await db.q(`update public.timesheet_entries set status = 'submitted' where id = $1`, [id]);
        return id;
      });
      await db.as(admin, () => db.q(`select public.decide_timesheet($1, true, null)`, [entry]));
      await db.as(fin, async () => {
        const f = (await db.one<{ f: Record<string, number> }>(`select public.engagement_finance($1) f`, [e])).f;
        expect(f).toMatchObject({ quoted: 40000, invoiced: 40000, received: 0, outstanding: 40000, direct_expenses: 3000, manpower_cost: 2000, contribution: 35000 });
        const ph = await db.q<{ id: string }>(`select id from public.payable_hours where manpower_id = $1`, [m]);
        const pay = (await db.one<{ id: string }>(`select public.pay_contractor($1, $2::uuid[], '2027-01-31', 'NEFT-123') id`, [m, ph.map((r) => r.id)])).id;
        expect((await db.one<{ amount: string }>(`select amount from public.manpower_payments where id = $1`, [pay])).amount).toBe("2000.00");
        expect(await db.fails(`select public.pay_contractor('${m}', array['${ph[0].id}']::uuid[], '2027-01-31', 'again')`)).toMatch(/unpaid hours/);
      });
      const pm = await db.createUser("project_manager");
      await db.as(pm, async () => {
        expect(await db.fails(`select public.engagement_finance('${e}')`)).toMatch(/not allowed/);
        expect((await db.q(`select 1 from public.expenses`)).length).toBe(0);
      });
    });
  });
});
