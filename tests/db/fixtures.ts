import type { Db } from "./harness";

const ALL_YES = JSON.stringify({
  business_fit: true, specific_requirement: true, budget: true, decision_authority: true,
  timeline: true, genuine_intent: true, next_step: true,
});
export const HASH = "a".repeat(64);

/** An accepted quotation (with a catalogue service in category "Social media") owned by `bd`. */
export async function accepted(db: Db) {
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
  return { bd, admin, lead, opp, q, svc };
}

export async function activeTemplate(db: Db, admin: string) {
  return db.as(admin, async () => {
    const t = (await db.one<{ id: string }>(
      `insert into public.document_templates (kind, name, body) values ('mou', 'Standard MOU', 'MOU between BBM and {{client.legal_name}} for {{quotation.total}}.') returning id`)).id;
    await db.q(`update public.document_templates set status = 'active' where id = $1`, [t]);
    return t;
  });
}


/** Accepted quote → client → signed MOU. */
export async function signedAgreement(db: Db) {
  const base = await accepted(db);
  const { bd, admin, q } = base;
  const client = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.convert_to_client($1) as id`, [q])).id);
  const t = await activeTemplate(db, admin);
  const a = (await db.as(bd, () => db.one<{ id: string }>(
    `insert into public.agreements (client_id, quotation_id, template_id, kind, title, body, created_by) values ($1, $2, $3, 'mou', 'MOU', 'Agreed text.', $4) returning id`, [client, q, t, bd]))).id;
  await db.as(admin, () => db.q(`select public.approve_agreement($1, $2)`, [a, HASH]));
  const r = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.request_signature($1, 'Asha', '', '') as id`, [a])).id);
  await db.as(admin, () => db.q(`select public.record_signature($1, 'signed', 'Signed copy by email', null)`, [r]));
  return { ...base, client, agreement: a };
}
