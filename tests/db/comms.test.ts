import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";
import { signedAgreement } from "./fixtures";

afterAll(() => pool.end());

async function draftFor(db: Db) {
  const s = await signedAgreement(db);
  const { bd, client } = s;
  const d = (await db.as(bd, () => db.one<{ id: string }>(
    `insert into public.email_drafts (client_id, purpose, to_addresses, subject, body) values ($1, 'onboarding', '{asha@example.test}', 'Welcome', 'Hello Asha') returning id`, [client]))).id;
  return { ...s, d };
}

describe("communication approval gate", () => {
  it("only approved, unchanged content can be claimed for sending; any change voids the approval", async () => {
    await withDb(async (db) => {
      const { admin, bd, d, q } = await draftFor(db);
      await db.as(bd, async () => {
        expect(await db.fails(`update public.email_drafts set status = 'approved' where id = '${d}'`)).toMatch(/submit, approve or send/);
        expect(await db.fails(`select public.claim_send('${d}')`)).toMatch(/not allowed/); // BD has no comms.send
        await db.q(`select public.submit_draft($1)`, [d]);
        expect(await db.fails(`select public.decide_draft('${d}', true)`)).toMatch(/not allowed/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`select public.claim_send('${d}')`)).toMatch(/only after approval/);
        expect(await db.fails(`select public.decide_draft('${d}', true, null, 'stale')`)).toMatch(/changed while you were reviewing/);
        await db.q(`select public.decide_draft($1, true)`, [d]);
      });
      // Editing the body after approval sends it back to draft.
      await db.as(bd, () => db.q(`update public.email_drafts set body = 'Hello Asha, welcome aboard' where id = $1`, [d]));
      expect((await db.one<{ status: string; approved_hash: string | null }>(`select status, approved_hash from public.email_drafts where id = $1`, [d]))).toEqual({ status: "draft", approved_hash: null });
      await db.as(bd, () => db.q(`select public.submit_draft($1)`, [d]));
      await db.as(admin, () => db.q(`select public.decide_draft($1, true)`, [d]));
      // Adding an attachment after approval also voids it.
      await db.as(bd, () => db.q(`insert into public.email_attachments (draft_id, kind, ref_id, label) values ($1, 'quotation', $2, 'Quotation')`, [d, q]));
      expect((await db.one<{ status: string }>(`select status from public.email_drafts where id = $1`, [d])).status).toBe("draft");
      await db.as(bd, () => db.q(`select public.submit_draft($1)`, [d]));
      await db.as(admin, async () => {
        await db.q(`select public.decide_draft($1, true)`, [d]);
        const job = (await db.one<{ j: { to: string[]; attachments: unknown[] } }>(`select public.claim_send($1) j`, [d])).j;
        expect(job.to).toEqual(["asha@example.test"]);
        expect(job.attachments).toHaveLength(1);
        expect(await db.fails(`select public.record_send_result('${d}', 'gmail', true, '', null)`)).toMatch(/provider message id/);
        await db.q(`select public.record_send_result($1, 'gmail', true, 'msg-123', null)`, [d]);
        const r = await db.one<{ status: string; provider_status: string }>(`select status, provider_status from public.email_drafts where id = $1`, [d]);
        expect(r).toEqual({ status: "sent", provider_status: "accepted" });
      });
      await db.as(bd, async () => {
        expect(await db.fails(`update public.email_drafts set body = 'x' where id = '${d}'`)).toMatch(/can no longer change/);
      });
      expect((await db.q(`select outcome from public.notification_logs where draft_id = $1`, [d])).length).toBe(1);
    });
  });

  it("missing credentials release the claim without sending; WhatsApp needs the 24-hour window", async () => {
    await withDb(async (db) => {
      const { admin, d } = await draftFor(db);
      await db.as(admin, async () => {
        await db.q(`select public.submit_draft($1)`, [d]);
        await db.q(`select public.decide_draft($1, true)`, [d]);
        await db.q(`select public.claim_send($1)`, [d]);
        await db.q(`select public.release_send($1, 'gmail', 'Awaiting credentials')`, [d]);
        expect((await db.one<{ status: string; sent_at: string | null }>(`select status, sent_at from public.email_drafts where id = $1`, [d]))).toEqual({ status: "approved", sent_at: null });
      });
      const acct = (await db.one<{ id: string }>(`insert into public.whatsapp_accounts (business_account_id, phone_number_id) values ('b', 'p-' || gen_random_uuid()) returning id`)).id;
      const contact = (await db.one<{ id: string }>(`insert into public.whatsapp_contacts (account_id, wa_user_id, wa_id, last_inbound_at) values ($1, 'IN.1', '919800000123', now() - interval '25 hours') returning id`, [acct])).id;
      const conv = (await db.one<{ id: string }>(`insert into public.whatsapp_conversations (contact_id) values ($1) returning id`, [contact])).id;
      const w = await db.as(admin, async () => {
        const id = (await db.one<{ id: string }>(`insert into public.email_drafts (channel, wa_conversation_id, body) values ('whatsapp', $1, 'Thanks, we will call you today') returning id`, [conv])).id;
        await db.q(`select public.submit_draft($1)`, [id]);
        await db.q(`select public.decide_draft($1, true)`, [id]);
        expect(await db.fails(`select public.claim_send('${id}')`)).toMatch(/24-hour/);
        return id;
      });
      await db.q(`update public.whatsapp_contacts set last_inbound_at = now() - interval '1 hour' where id = $1`, [contact]);
      await db.as(admin, async () => {
        const job = (await db.one<{ j: { wa_to: { wa_id: string } } }>(`select public.claim_send($1) j`, [w])).j;
        expect(job.wa_to.wa_id).toBe("919800000123");
        await db.q(`select public.record_send_result($1, 'whatsapp', true, 'wamid.ABC', null)`, [w]);
      });
      const m = await db.one<{ direction: string; status: string }>(`select direction, status from public.whatsapp_messages where provider_message_id = 'wamid.ABC'`);
      expect(m).toEqual({ direction: "outbound", status: "sent" });
    });
  });

  it("notifications are generated once per fact and each person sees only their own", async () => {
    await withDb(async (db) => {
      const admin = await db.createUser("admin");
      const bd = await db.createUser("business_development");
      await db.q(`insert into public.leads (contact_name, original_source, priority) values ('Unowned', 'website', 4)`);
      const lead = (await db.one<{ id: string }>(`insert into public.leads (contact_name, original_source, priority, owner_id) values ('Owned', 'referral', 1, $1) returning id`, [bd])).id;
      await db.q(`insert into public.followups (lead_id, assigned_to, due_at, note) values ($1, $2, now() - interval '1 hour', 'Call back')`, [lead, bd]);
      await db.as(bd, async () => { expect(await db.fails(`select public.generate_notifications()`)).toMatch(/not allowed/); });
      const n1 = await db.as(admin, async () => (await db.one<{ n: number }>(`select public.generate_notifications() n`)).n);
      expect(n1).toBeGreaterThanOrEqual(2);
      expect(await db.as(admin, async () => (await db.one<{ n: number }>(`select public.generate_notifications() n`)).n)).toBe(0);
      await db.as(bd, async () => {
        const mine = await db.q<{ kind: string }>(`select kind from public.notifications`);
        expect(mine.map((r) => r.kind)).toEqual(["followup_due"]);
      });
      await db.as(admin, async () => {
        expect((await db.q<{ kind: string }>(`select kind from public.notifications where kind = 'unassigned_lead'`)).length).toBeGreaterThanOrEqual(1);
      });
    });
  });
});
