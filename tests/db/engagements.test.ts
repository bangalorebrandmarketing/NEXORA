import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";
import { signedAgreement } from "./fixtures";

afterAll(() => pool.end());

async function pmFor(db: Db) { return db.createUser("project_manager"); }

/** A retainer Jan–Jun 2027, 12 posts + 1 report per month, activated. */
async function activeRetainer(db: Db, policy: "expire" | "carry_forward" | "require_approval") {
  const s = await signedAgreement(db);
  const { admin, client, agreement } = s;
  const e = (await db.as(admin, () => db.one<{ id: string }>(
    `insert into public.engagements (client_id, type, title, start_date, original_end_date, period_frequency, unused_policy, payment_condition, created_by)
     values ($1, 'retainer', 'Social retainer', '2027-01-01', '2027-06-30', 'monthly', $2, '50% advance before start', $3) returning id`, [client, policy, admin]))).id;
  await db.as(admin, async () => {
    await db.q(`insert into public.engagement_commitments (engagement_id, name, kind, quantity) values ($1, 'Social post', 'digital_content', 12)`, [e]);
    await db.q(`insert into public.engagement_commitments (engagement_id, name, kind, quantity, due_anchor, due_offset_days) values ($1, 'Performance report', 'report', 1, 'period_end', 5)`, [e]);
    await db.q(`update public.engagements set status = 'commercial_review' where id = $1`, [e]);
    await db.q(`select public.mark_engagement_signed($1, $2)`, [e, agreement]);
  });
  return { ...s, e };
}

describe("engagements", () => {
  it("activation needs signed agreement and a confirmed payment condition; retainer periods and deliverables are generated", async () => {
    await withDb(async (db) => {
      const { admin, e } = await activeRetainer(db, "expire");
      await db.as(admin, async () => {
        expect(await db.fails(`select public.activate_engagement('${e}')`)).toMatch(/payment condition/);
        expect(await db.fails(`update public.engagements set status = 'active' where id = '${e}'`)).toMatch(/proper action/);
        expect(await db.fails(`select public.confirm_payment_condition('${e}', '')`)).toMatch(/record how/);
        await db.q(`select public.confirm_payment_condition($1, 'UTR 1234 advance received 2 Jan')`, [e]);
        expect((await db.one<{ n: number }>(`select public.activate_engagement($1) as n`, [e])).n).toBe(6);
        expect(await db.fails(`update public.engagements set unused_policy = 'carry_forward' where id = '${e}'`)).toMatch(/locked/);
        expect(await db.fails(`insert into public.engagement_commitments (engagement_id, name, quantity) values ('${e}', 'x', 1)`)).toMatch(/locked/);
      });
      const periods = await db.q<{ seq: number; start_date: string; end_date: string; status: string }>(`select seq, start_date::text, end_date::text, status from public.retainer_periods where engagement_id = $1 order by seq`, [e]);
      expect(periods[0]).toEqual({ seq: 1, start_date: "2027-01-01", end_date: "2027-01-31", status: "active" });
      expect(periods[5].end_date).toBe("2027-06-30");
      const jan = await db.q<{ title: string; original_due_date: string }>(`select title, original_due_date::text from public.deliverables d join public.retainer_periods p on p.id = d.period_id where p.engagement_id = $1 and p.seq = 1 order by original_due_date, title`, [e]);
      expect(jan.length).toBe(13);
      expect(jan.at(-1)).toEqual({ title: "Performance report", original_due_date: "2027-02-05" });
    });
  });

  it("deliverables follow the state machine; client decisions are recorded with a late-decision delay, never rewriting dates", async () => {
    await withDb(async (db) => {
      const { admin, client, e } = await activeRetainer(db, "expire");
      await db.as(admin, async () => {
        await db.q(`select public.confirm_payment_condition($1, 'UTR 1234 advance received')`, [e]);
        await db.q(`select public.activate_engagement($1)`, [e]);
      });
      const pm = await pmFor(db);
      const d = (await db.one<{ id: string; original_due_date: string }>(`select d.id, d.original_due_date::text from public.deliverables d join public.retainer_periods p on p.id = d.period_id where d.engagement_id = $1 and p.seq = 1 and d.title = 'Social post 1/12'`, [e]));
      const portal = await db.createUser("client", { clientId: client });
      // PM cannot see the client (not account manager) → admin drives here.
      await db.as(pm, async () => { expect((await db.q(`select 1 from public.deliverables where id = $1`, [d.id])).length).toBe(0); });
      await db.as(admin, async () => {
        expect(await db.fails(`update public.deliverables set status = 'approved' where id = '${d.id}'`)).toMatch(/not allowed/);
        for (const st of ["production", "internal_qa", "submitted", "awaiting_client"]) await db.q(`update public.deliverables set status = $2 where id = $1`, [d.id, st]);
        expect(await db.fails(`update public.deliverables set status = 'approved' where id = '${d.id}'`)).toMatch(/client_decide_deliverable/);
        expect(await db.fails(`update public.deliverables set original_due_date = '2027-03-01' where id = '${d.id}'`)).toMatch(/original due date/);
      });
      // Make the decision late: review window already passed.
      await db.q(`update public.deliverables set client_decision_due = (now() at time zone 'Asia/Kolkata')::date - 3 where id = $1`, [d.id]);
      await db.as(portal, async () => {
        expect(await db.fails(`select public.client_decide_deliverable('${d.id}', false, '')`)).toMatch(/what should change/);
        await db.q(`select public.client_decide_deliverable($1, true, 'Looks good')`, [d.id]);
        expect((await db.q(`select 1 from public.delay_records`)).length).toBe(0); // clients do not see delay records
      });
      const delay = await db.one<{ id: string; days_late: number; cause: string; proposed_new_date: string }>(`select id, days_late, cause, proposed_new_date::text from public.delay_records where deliverable_id = $1`, [d.id]);
      expect(delay.cause).toBe("client_approval_late");
      expect(delay.days_late).toBe(3);
      const row = await db.one<{ status: string; original_due_date: string; revised_due_date: string | null }>(`select status, original_due_date::text, revised_due_date from public.deliverables where id = $1`, [d.id]);
      expect(row).toEqual({ status: "approved", original_due_date: d.original_due_date, revised_due_date: null });
      await db.as(admin, () => db.q(`select public.decide_delay($1, true)`, [delay.id]));
      expect((await db.one<{ r: string }>(`select revised_due_date::text r from public.deliverables where id = $1`, [d.id])).r).toBe(delay.proposed_new_date);
    });
  });

  it("unused deliverables follow the agreed policy; require_approval blocks closing until each is decided", async () => {
    for (const policy of ["expire", "carry_forward", "require_approval"] as const) {
      await withDb(async (db) => {
        const { admin, e } = await activeRetainer(db, policy);
        await db.as(admin, async () => {
          await db.q(`select public.confirm_payment_condition($1, 'UTR advance received')`, [e]);
          await db.q(`select public.activate_engagement($1)`, [e]);
        });
        const p1 = (await db.one<{ id: string }>(`select id from public.retainer_periods where engagement_id = $1 and seq = 1`, [e])).id;
        if (policy === "require_approval") {
          await db.as(admin, async () => {
            expect(await db.fails(`select public.close_retainer_period('${p1}')`)).toMatch(/approver must decide/);
            const ids = await db.q<{ id: string }>(`select id from public.deliverables where period_id = $1`, [p1]);
            for (const [i, r] of ids.entries()) await db.q(`select public.resolve_unused_deliverable($1, $2)`, [r.id, i === 0 ? "carry_forward" : "expire"]);
            await db.q(`select public.close_retainer_period($1)`, [p1]);
          });
          expect((await db.one<{ n: string }>(`select count(*) n from public.deliverables d join public.retainer_periods p on p.id = d.period_id where p.engagement_id = $1 and p.seq = 2 and d.carried_from_id is not null`, [e])).n).toBe("1");
        } else {
          const r = await db.as(admin, async () => (await db.one<{ r: { carried_forward: number; expired: number } }>(`select public.close_retainer_period($1) r`, [p1])).r);
          expect(r).toEqual(policy === "expire" ? { carried_forward: 0, expired: 13 } : { carried_forward: 13, expired: 0 });
        }
        expect((await db.one<{ status: string }>(`select status from public.retainer_periods where engagement_id = $1 and seq = 2`, [e])).status).toBe("active");
      });
    }
  });

  it("pause, renewal and termination need an authorised amendment", async () => {
    await withDb(async (db) => {
      const { admin, bd, e } = await activeRetainer(db, "expire");
      await db.as(admin, async () => {
        await db.q(`select public.confirm_payment_condition($1, 'UTR advance received')`, [e]);
        await db.q(`select public.activate_engagement($1)`, [e]);
      });
      await db.as(bd, async () => {
        expect(await db.fails(`select public.amend_engagement('${e}', 'pause', 'Client asked to pause', current_date, null, null)`)).toMatch(/not allowed/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`update public.engagements set status = 'paused' where id = '${e}'`)).toMatch(/proper action/);
        await db.q(`select public.amend_engagement($1, 'pause', 'Client asked to pause for March', '2027-03-01', null, 'Email 20 Feb')`, [e]);
        expect(await db.fails(`select public.amend_engagement('${e}', 'renewal', 'Renew', '2027-07-01', '2027-12-31', null)`)).toMatch(/not possible/);
        await db.q(`select public.amend_engagement($1, 'resume', 'Resuming in April', '2027-04-01', null, null)`, [e]);
        await db.q(`select public.amend_engagement($1, 'renewal', 'Renewed for six months', '2027-07-01', '2027-12-31', 'Signed renewal')`, [e]);
      });
      expect((await db.one<{ n: string }>(`select count(*) n from public.retainer_periods where engagement_id = $1`, [e])).n).toBe("12");
      const eng = await db.one<{ original_end_date: string; revised_end_date: string }>(`select original_end_date::text, revised_end_date::text from public.engagements where id = $1`, [e]);
      expect(eng).toEqual({ original_end_date: "2027-06-30", revised_end_date: "2027-12-31" });
      expect((await db.q(`select 1 from public.engagement_amendments where engagement_id = $1`, [e])).length).toBe(3);
    });
  });
});
