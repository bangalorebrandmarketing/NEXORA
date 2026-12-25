import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";

afterAll(() => pool.end());

const ALL_YES = JSON.stringify({
  business_fit: true, specific_requirement: true, budget: true, decision_authority: true,
  timeline: true, genuine_intent: true, next_step: true,
});
const HASH = "a".repeat(64);

/** An accepted quotation (with a catalogue service in category "Social media") owned by `bd`. */
async function accepted(db: Db) {
  const bd = await db.createUser("business_development");
  const admin = await db.createUser("admin");
  const lead = (await db.one<{ id: string }>(
    `insert into public.leads (contact_name, company_name, email, phone_e164, original_source, priority, owner_id)
     values ('Asha', 'Asha Bakes', 'asha@example.test', '+919800000123', 'referral', 1, $1) returning id`, [bd])).id;
  await db.as(bd, () => db.q(`select public.submit_qualification_review($1, 'approved', $2::jsonb)`, [lead, ALL_YES]));
  const opp = (await db.as(bd, () => db.one<{ id: string }>(
    `insert into public.opportunities (lead_id, title, owner_id) values ($1, 'Retainer', $2) returning id`, [lead, bd]))).id;
  const brd = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.new_brd_version($1) as id`, [opp])).id);
  await db.as(bd, () => db.q(`update public.brd_versions set content = '{"objectives":"Grow"}', status = 'submitted' where id = $1`, [brd]));
  await db.as(admin, () => db.q(`select public.decide_brd($1, true)`, [brd]));
  const svc = await db.as(admin, async () => (await db.one<{ id: string }>(
    `insert into public.services (code, name, category, pricing_model, list_price)
     values ('smm-' || substr(md5(random()::text), 1, 6), 'Social media management', 'Social media', 'monthly', 40000) returning id`)).id);
  const q = (await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id) values ($1, $2) returning id`, [opp, brd]))).id;
  await db.as(bd, () => db.q(`insert into public.quotation_items (quotation_id, service_id, name, pricing_model, quantity, unit_price) values ($1, $2, 'SMM', 'monthly', 1, 40000)`, [q, svc]));
  await db.as(bd, () => db.q(`select public.submit_quotation($1)`, [q]));
  await db.as(admin, () => db.q(`select public.decide_quotation($1, true)`, [q]));
  await db.as(bd, () => db.q(`select public.accept_quotation($1, 'Email from Asha on 2 Jan')`, [q]));
  return { bd, admin, lead, opp, q };
}

async function activeTemplate(db: Db, admin: string) {
  return db.as(admin, async () => {
    const t = (await db.one<{ id: string }>(
      `insert into public.document_templates (kind, name, body) values ('mou', 'Standard MOU', 'MOU between BBM and {{client.legal_name}} for {{quotation.total}}.') returning id`)).id;
    await db.q(`update public.document_templates set status = 'active' where id = $1`, [t]);
    return t;
  });
}

describe("client conversion", () => {
  it("only an accepted quotation converts; it is idempotent and links lead and opportunity", async () => {
    await withDb(async (db) => {
      const { bd, lead, opp, q } = await accepted(db);
      const c1 = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.convert_to_client($1) as id`, [q])).id);
      const c2 = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.convert_to_client($1) as id`, [q])).id);
      expect(c2).toBe(c1);
      const row = await db.one<{ display_name: string; account_manager_id: string; status: string }>(`select display_name, account_manager_id, status from public.clients where id = $1`, [c1]);
      expect(row).toEqual({ display_name: "Asha Bakes", account_manager_id: bd, status: "onboarding" });
      expect((await db.one<{ status: string; client_id: string }>(`select status, client_id from public.leads where id = $1`, [lead]))).toEqual({ status: "converted", client_id: c1 });
      expect((await db.one<{ stage: string }>(`select stage from public.opportunities where id = $1`, [opp])).stage).toBe("won");
      // BD (account manager) can read the client and its primary contact.
      await db.as(bd, async () => {
        expect((await db.q(`select 1 from public.client_contacts where client_id = $1 and is_primary`, [c1])).length).toBe(1);
      });
      const other = await db.createUser("business_development");
      await db.as(other, async () => {
        expect(await db.fails(`select public.convert_to_client('${q}')`)).toMatch(/not allowed/);
        expect((await db.q(`select 1 from public.clients where id = $1`, [c1])).length).toBe(0);
      });
    });
  });
});

describe("templates and agreements", () => {
  it("active templates are immutable; agreements need an accepted quote, filled placeholders and agreements.approve", async () => {
    await withDb(async (db) => {
      const { bd, admin, q } = await accepted(db);
      const client = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.convert_to_client($1) as id`, [q])).id);
      const t = await activeTemplate(db, admin);
      await db.as(admin, async () => {
        expect(await db.fails(`update public.document_templates set body = 'changed' where id = '${t}'`)).toMatch(/immutable/);
      });
      await db.as(bd, async () => {
        expect(await db.fails(`insert into public.document_templates (kind, name, body) values ('mou', 'x', 'y')`)).toMatch(/row-level security/);
      });
      const a = (await db.as(bd, () => db.one<{ id: string }>(
        `insert into public.agreements (client_id, quotation_id, template_id, kind, title, body, created_by)
         values ($1, $2, $3, 'mou', 'MOU', 'MOU between BBM and {{client.legal_name}}.', $4) returning id`, [client, q, t, bd]))).id;
      await db.as(bd, async () => {
        expect(await db.fails(`select public.approve_agreement('${a}', '${HASH}')`)).toMatch(/not allowed/);
        expect(await db.fails(`update public.agreements set status = 'approved' where id = '${a}'`)).toMatch(/not allowed here/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`select public.approve_agreement('${a}', '${HASH}')`)).toMatch(/placeholder/);
      });
      await db.as(bd, () => db.q(`update public.agreements set body = 'MOU between BBM and Asha Bakes Pvt Ltd.' where id = $1`, [a]));
      const no = await db.as(admin, async () => (await db.one<{ n: string }>(`select public.approve_agreement($1, $2) as n`, [a, HASH])).n);
      expect(no).toMatch(/^BBM-A-\d{4}-\d{4}$/);
      await db.as(bd, async () => {
        expect(await db.fails(`update public.agreements set body = 'edited' where id = '${a}'`)).toMatch(/immutable/);
      });

      // Signature: request (BD), record (admin only, with evidence), then frozen.
      const r = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.request_signature($1, 'Asha Rao', 'asha@example.test', 'Director') as id`, [a])).id);
      expect((await db.one<{ status: string }>(`select status from public.agreements where id = $1`, [a])).status).toBe("sent_for_signature");
      await db.as(bd, async () => {
        expect(await db.fails(`select public.record_signature('${r}', 'signed', 'Signed copy by email', null)`)).toMatch(/not allowed/);
        expect(await db.fails(`insert into public.signature_requests (agreement_id, signer_name, signed_content_sha256) values ('${a}', 'x', '${HASH}')`)).toMatch(/row-level security|permission denied/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`select public.record_signature('${r}', 'signed', '', null)`)).toMatch(/evidence/);
        await db.q(`select public.record_signature($1, 'signed', 'Signed PDF received by email from Asha Rao on 3 Jan', null)`, [r]);
        expect(await db.fails(`update public.agreements set status = 'void', void_reason = 'x' where id = '${a}'`)).toMatch(/cannot change/);
      });
      expect((await db.one<{ status: string }>(`select status from public.agreements where id = $1`, [a])).status).toBe("signed");
      expect((await db.q(`select 1 from public.audit_logs where action in ('agreement_approved', 'signature_signed', 'client_converted')`)).length).toBe(3);
    });
  });
});

describe("onboarding checklist", () => {
  it("is generated from entity type, GST/PO flags and quoted services; clients submit, staff verify; passwords are refused", async () => {
    await withDb(async (db) => {
      const { bd, q } = await accepted(db);
      const client = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.convert_to_client($1) as id`, [q])).id);
      await db.as(bd, async () => {
        expect(await db.fails(`select public.generate_onboarding_checklist('${client}')`)).toMatch(/entity type/);
        await db.q(`update public.clients set entity_type = 'proprietorship', gst_registered = false where id = $1`, [client]);
      });
      const cl = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.generate_onboarding_checklist($1) as id`, [client])).id);
      const keys = (await db.q<{ template_key: string }>(`select template_key from public.onboarding_items where checklist_id = $1 order by position`, [cl])).map((r) => r.template_key);
      expect(keys).toContain("pan");               // proprietorship
      expect(keys).not.toContain("gst_certificate"); // not GST registered
      expect(keys).not.toContain("purchase_order");  // no PO needed
      expect(keys).toContain("audience");           // social media service quoted

      const portal = await db.createUser("client", { clientId: client });
      const item = (await db.one<{ id: string }>(`select id from public.onboarding_items where checklist_id = $1 and template_key = 'billing_address'`, [cl])).id;
      await db.as(portal, async () => {
        expect((await db.q(`select 1 from public.onboarding_items where checklist_id = $1`, [cl])).length).toBe(keys.length);
        expect(await db.fails(`update public.onboarding_items set value_text = 'password: hunter2', status = 'submitted' where id = '${item}'`)).toMatch(/no_passwords/);
        expect(await db.fails(`update public.onboarding_items set status = 'verified' where id = '${item}'`)).toMatch(/only submit/);
        await db.q(`update public.onboarding_items set value_text = '12 MG Road, Bengaluru', status = 'submitted' where id = $1`, [item]);
        expect((await db.q(`select 1 from public.agreements`)).length).toBe(0);
      });
      await db.as(bd, () => db.q(`update public.onboarding_items set status = 'verified' where id = $1`, [item]));
      const r = await db.one<{ status: string; submitted_by: string; reviewed_by: string }>(`select status, submitted_by, reviewed_by from public.onboarding_items where id = $1`, [item]);
      expect(r).toEqual({ status: "verified", submitted_by: portal, reviewed_by: bd });
      await db.as(portal, async () => {
        expect(await db.fails(`update public.onboarding_items set value_text = 'x', status = 'submitted' where id = '${item}'`)).toMatch(/only submit/);
      });
      // Another client sees nothing.
      const otherClient = await db.createClient("Other Co");
      const otherPortal = await db.createUser("client", { clientId: otherClient });
      await db.as(otherPortal, async () => {
        expect((await db.q(`select 1 from public.onboarding_items where checklist_id = $1`, [cl])).length).toBe(0);
        expect((await db.q(`select 1 from public.client_contacts where client_id = $1`, [client])).length).toBe(0);
      });
    });
  });
});
