import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb } from "./harness";
import { signedAgreement } from "./fixtures";

afterAll(() => pool.end());

describe("referrals", () => {
  it("attributes a lead once, releases conversion points only after the payment condition, and redeems within the balance", async () => {
    await withDb(async (db) => {
      const { admin, bd, lead, client } = await signedAgreement(db);
      const partner = await db.as(admin, async () => {
        await db.q(`update public.referral_settings set points_per_referral = 10, points_per_conversion = 100, release_condition = 'first_payment_received'`);
        return (await db.one<{ id: string }>(`insert into public.referral_partners (code, name) values ('PARTNER-1', 'Ravi') returning id`)).id;
      });
      await db.as(bd, async () => {
        expect(await db.fails(`select public.attribute_referral('${lead}', 'PARTNER-1')`)).toMatch(/not allowed/);
        expect(await db.fails(`insert into public.referrals (partner_id, lead_id) values ('${partner}', '${lead}')`)).toMatch(/row-level security|permission denied|only through/);
      });
      const ref = await db.as(admin, async () => {
        expect(await db.fails(`select public.attribute_referral('${lead}', 'NOPE')`)).toMatch(/No referral partner/);
        const id = (await db.one<{ id: string }>(`select public.attribute_referral($1, 'partner-1') id`, [lead])).id;
        expect(await db.fails(`select public.attribute_referral('${lead}', 'PARTNER-1')`)).toMatch(/already attributed/);
        await db.q(`update public.referrals set status = 'reward_released' where id = $1`, [id]); // no update policy
        expect((await db.one<{ status: string }>(`select status from public.referrals where id = $1`, [id])).status).toBe("referred");
        // Converted client, but no payment yet: nothing is released.
        expect(await db.fails(`select public.release_referral_reward('${id}')`)).toMatch(/payment condition \(first payment received\) is not met/);
        return id;
      });
      expect((await db.one<{ referral_partner_id: string }>(`select referral_partner_id from public.leads where id = $1`, [lead])).referral_partner_id).toBe(partner);
      const fin = await db.createUser("finance");
      await db.as(fin, () => db.q(`select public.record_payment($1, '2026-12-05', 5000, 'upi', 'UTR9', 'Bank statement line', '[]')`, [client]));
      await db.as(admin, async () => {
        expect((await db.one<{ p: number }>(`select public.release_referral_reward($1) p`, [ref])).p).toBe(100);
        expect(await db.fails(`select public.release_referral_reward('${ref}')`)).toMatch(/already reward released/);
        expect(await db.fails(`select public.void_referral('${ref}', 'changed mind')`)).toMatch(/unreleased/);
        const bal = await db.one<{ b: string }>(`select sum(points)::text b from public.referral_points where partner_id = $1`, [partner]);
        expect(bal.b).toBe("110");
        expect(await db.fails(`select public.redeem_referral_points('${partner}', 500, 'Gift card')`)).toMatch(/Only 110 points/);
        await db.q(`select public.redeem_referral_points($1, 100, 'Gift voucher handed over')`, [partner]);
      });
      // Even the database owner cannot rewrite the ledger.
      expect(await db.fails(`update public.referral_points set points = 1 where partner_id = '${partner}'`)).toMatch(/immutable/);
    });
  });
});

describe("AI request log", () => {
  it("records who asked; only the requester reviews once; the log cannot be edited or deleted", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const other = await db.createUser("business_development");
      const emp = await db.createUser("employee");
      const admin = await db.createUser("admin");
      const id = await db.as(bd, async () => (await db.one<{ id: string }>(
        `insert into public.ai_requests (purpose, entity_type, entity_id, provider, status, output) values ('lead_summary', 'lead', gen_random_uuid(), 'none', 'awaiting_credentials', null) returning id`)).id);
      await db.as(emp, async () => {
        expect(await db.fails(`insert into public.ai_requests (purpose, entity_type, entity_id, provider, status) values ('lead_summary', 'lead', gen_random_uuid(), 'none', 'disabled')`)).toMatch(/row-level security/);
      });
      await db.as(other, async () => {
        expect((await db.q(`select 1 from public.ai_requests where id = $1`, [id])).length).toBe(0);
      });
      await db.as(bd, async () => {
        expect(await db.fails(`update public.ai_requests set output = '{"x":1}' where id = '${id}'`)).toMatch(/permission denied|cannot be changed/);
        await db.q(`update public.ai_requests set review = 'discarded' where id = $1`, [id]);
        expect(await db.fails(`update public.ai_requests set review = 'used' where id = '${id}'`)).toMatch(/already reviewed/);
        await db.q(`delete from public.ai_requests where id = $1`, [id]); // no delete policy: nothing is removed
        expect((await db.q(`select 1 from public.ai_requests where id = $1`, [id])).length).toBe(1);
      });
      await db.as(admin, async () => {
        expect((await db.q(`select 1 from public.ai_requests where id = $1`, [id])).length).toBe(1);
        await db.q(`update public.ai_settings set claude_allowed = true`);
      });
      await db.as(bd, async () => {
        await db.q(`update public.ai_settings set claude_allowed = false`); // not settings.manage: RLS updates nothing
        expect((await db.one<{ claude_allowed: boolean }>(`select claude_allowed from public.ai_settings`)).claude_allowed).toBe(true);
      });
    });
  });
});
