import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";

afterAll(() => pool.end());

const ALL_YES = JSON.stringify({
  business_fit: true, specific_requirement: true, budget: true, decision_authority: true,
  timeline: true, genuine_intent: true, next_step: true,
});

/** A qualified lead owned by `bd`, with an opportunity. */
async function setup(db: Db) {
  const bd = await db.createUser("business_development");
  const admin = await db.createUser("admin");
  const lead = (await db.one<{ id: string }>(
    `insert into public.leads (contact_name, phone_e164, original_source, priority, owner_id) values ('Asha', '+919800000099', 'referral', 1, $1) returning id`, [bd])).id;
  await db.as(bd, () => db.q(`select public.submit_qualification_review($1, 'approved', $2::jsonb)`, [lead, ALL_YES]));
  const opp = await db.as(bd, () => db.one<{ id: string }>(
    `insert into public.opportunities (lead_id, title, owner_id) values ($1, 'Social media retainer', $2) returning id`, [lead, bd]));
  return { bd, admin, lead, opp: opp.id };
}

async function approvedBrd(db: Db, bd: string, admin: string, opp: string) {
  const id = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.new_brd_version($1) as id`, [opp])).id);
  await db.as(bd, () => db.q(`update public.brd_versions set content = '{"objectives":"Grow Instagram"}', status = 'submitted', submitted_at = now() where id = $1`, [id]));
  await db.as(admin, () => db.q(`select public.decide_brd($1, true)`, [id]));
  return id;
}

async function service(db: Db, admin: string) {
  return db.as(admin, async () => {
    await db.q(`insert into public.role_cost_rates (role_label, hourly_cost) values ('designer', 500), ('strategist', 1000) on conflict do nothing`);
    const s = await db.one<{ id: string }>(
      `insert into public.services (code, name, category, pricing_model, list_price, task_template)
       values ('ig-mgmt-' || substr(md5(random()::text), 1, 6), 'Instagram management', 'Social', 'monthly', 40000,
       '[{"task":"Design","role":"designer","hours":20},{"task":"Strategy","role":"strategist","hours":5}]') returning id`);
    await db.q(`insert into public.service_costing (service_id, floor_unit_price, direct_cost_per_unit) values ($1, 25000, 1000)`, [s.id]);
    return s.id;
  });
}

describe("BRD versions", () => {
  it("approval is by brd.approve only; approved content is immutable; new versions copy content", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      const v1 = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.new_brd_version($1) as id`, [opp])).id);
      await db.as(bd, () => db.q(`update public.brd_versions set content = '{"scope":"12 posts"}' where id = $1`, [v1]));
      await db.as(bd, () => db.q(`update public.brd_versions set status = 'submitted' where id = $1`, [v1]));
      await db.as(bd, async () => {
        expect(await db.fails(`update public.brd_versions set content = '{"scope":"x"}' where id = '${v1}'`)).toMatch(/submitted BRD/);
        expect(await db.fails(`update public.brd_versions set status = 'approved' where id = '${v1}'`)).toMatch(/decide_brd/);
        expect(await db.fails(`select public.decide_brd('${v1}', true)`)).toMatch(/not allowed/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`select public.decide_brd('${v1}', false)`)).toMatch(/needs a reason/);
        await db.q(`select public.decide_brd($1, true)`, [v1]);
      });
      await db.as(bd, async () => {
        expect(await db.fails(`update public.brd_versions set content = '{"scope":"changed"}' where id = '${v1}'`)).toMatch(/immutable/);
        const v2 = (await db.one<{ id: string }>(`select public.new_brd_version($1, 'Add reels') as id`, [opp])).id;
        const r = await db.one<{ version: number; content: { scope: string } }>(`select version, content from public.brd_versions where id = $1`, [v2]);
        expect(r).toEqual({ version: 2, content: { scope: "12 posts" } });
        expect(await db.fails(`select public.new_brd_version('${opp}')`)).toMatch(/brd_one_open_draft/);
        await db.q(`update public.brd_versions set status = 'submitted' where id = $1`, [v2]);
      });
      const v2id = (await db.one<{ id: string }>(`select id from public.brd_versions where opportunity_id = $1 and version = 2`, [opp])).id;
      await db.as(admin, () => db.q(`select public.decide_brd($1, true)`, [v2id]));
      const statuses = await db.q<{ version: number; status: string }>(`select version, status from public.brd_versions where opportunity_id = $1 order by version`, [opp]);
      expect(statuses).toEqual([{ version: 1, status: "superseded" }, { version: 2, status: "approved" }]);
      expect((await db.q(`select 1 from public.audit_logs where action = 'brd_approved'`)).length).toBeGreaterThanOrEqual(2);
    });
  });

  it("verified research facts need a source; AI output can only be a hypothesis", async () => {
    await withDb(async (db) => {
      const { bd, opp } = await setup(db);
      await db.as(bd, async () => {
        const r = await db.one<{ id: string }>(`insert into public.research_records (opportunity_id, industry) values ($1, 'Silk sarees') returning id`, [opp]);
        expect(await db.fails(`insert into public.research_facts (research_id, statement, kind) values ('${r.id}', 'Has 10k followers', 'verified')`)).toMatch(/verified_needs_source/);
        expect(await db.fails(`insert into public.research_facts (research_id, statement, kind, source_url, ai_generated) values ('${r.id}', 'x', 'verified', 'https://a.b', true)`)).toMatch(/ai_is_hypothesis/);
        await db.q(`insert into public.research_facts (research_id, statement, kind, source_url) values ($1, 'Has 10k followers', 'verified', 'https://instagram.com/x')`, [r.id]);
      });
    });
  });
});

describe("quotations", () => {
  it("needs an approved BRD; items lock after submission; totals are computed", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      const svc = await service(db, admin);
      const draftBrd = await db.as(bd, async () => (await db.one<{ id: string }>(`select public.new_brd_version($1) as id`, [opp])).id);
      await db.as(bd, async () => {
        expect(await db.fails(`insert into public.quotations (opportunity_id, brd_version_id) values ('${opp}', '${draftBrd}')`)).toMatch(/approved BRD/);
      });
      await db.as(bd, () => db.q(`update public.brd_versions set status = 'submitted' where id = $1`, [draftBrd]));
      await db.as(admin, () => db.q(`select public.decide_brd($1, true)`, [draftBrd]));
      const q = await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id, tax_percent) values ($1, $2, 18) returning id`, [opp, draftBrd]));
      await db.as(bd, async () => {
        await db.q(`insert into public.quotation_items (quotation_id, service_id, name, pricing_model, quantity, unit_price, discount) values ($1, $2, 'Instagram management', 'monthly', 3, 40000, 10000)`, [q.id, svc]);
        await db.q(`insert into public.quotation_items (quotation_id, name, pricing_model, quantity, unit_price, complimentary) values ($1, 'Brand audit', 'one_time', 1, 15000, true)`, [q.id]);
      });
      const t = await db.one(`select subtotal, discount_total, tax_amount, total from public.quotations where id = $1`, [q.id]);
      expect(t).toEqual({ subtotal: "120000.00", discount_total: "10000.00", tax_amount: "19800.00", total: "129800.00" });
      await db.as(bd, () => db.q(`select public.submit_quotation($1)`, [q.id]));
      await db.as(bd, async () => {
        expect(await db.fails(`update public.quotation_items set unit_price = 1 where quotation_id = '${q.id}'`)).toMatch(/locked/);
        expect(await db.fails(`update public.quotations set terms = 'x' where id = '${q.id}'`)).toMatch(/locked/);
        expect(await db.fails(`update public.quotations set status = 'approved' where id = '${q.id}'`)).toMatch(/not allowed/);
      });
    });
  });

  it("BD cannot see internal costs; the complimentary line still carries internal hours", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      const svc = await service(db, admin);
      const brd = await approvedBrd(db, bd, admin, opp);
      const q = await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id) values ($1, $2) returning id`, [opp, brd]));
      await db.as(bd, () => db.q(`insert into public.quotation_items (quotation_id, service_id, name, pricing_model, quantity, unit_price, complimentary) values ($1, $2, 'Free month', 'monthly', 1, 40000, true)`, [q.id, svc]));
      await db.as(bd, async () => {
        expect(await db.q(`select * from public.quotation_item_costs`)).toEqual([]);
        expect(await db.q(`select * from public.role_cost_rates`)).toEqual([]);
        expect(await db.q(`select * from public.service_costing`)).toEqual([]);
      });
      const cost = await db.as(admin, () => db.one<{ est_hours: string; internal_cost: string }>(
        `select c.est_hours, c.internal_cost from public.quotation_item_costs c join public.quotation_items i on i.id = c.item_id where i.quotation_id = $1`, [q.id]));
      // 20h designer @500 + 5h strategist @1000 = 15,000 labour + 1,000 direct
      expect(cost).toEqual({ est_hours: "25.00", internal_cost: "16000.00" });
    });
  });

  it("below floor needs an admin override with a reason; acceptance freezes a snapshot", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      const svc = await service(db, admin);
      const brd = await approvedBrd(db, bd, admin, opp);
      const q = await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id, terms) values ($1, $2, '50% advance') returning id`, [opp, brd]));
      await db.as(bd, () => db.q(`insert into public.quotation_items (quotation_id, service_id, name, pricing_model, quantity, unit_price) values ($1, $2, 'Instagram management', 'monthly', 1, 20000)`, [q.id, svc]));
      await db.as(bd, () => db.q(`select public.submit_quotation($1)`, [q.id]));
      await db.as(bd, async () => {
        expect(await db.fails(`select public.decide_quotation('${q.id}', true)`)).toMatch(/not allowed/);
      });
      await db.as(admin, async () => {
        expect(await db.fails(`select public.decide_quotation('${q.id}', true)`)).toMatch(/override reason/);
        const r = await db.one<{ r: { contribution: number; below_floor_lines: number } }>(`select public.decide_quotation($1, true, 'Launch partner rate for portfolio') as r`, [q.id]);
        expect(r.r.below_floor_lines).toBe(1);
      });
      const approved = await db.one<{ status: string; number: string; override_reason: string }>(`select status, number, override_reason from public.quotations where id = $1`, [q.id]);
      expect(approved.status).toBe("approved");
      expect(approved.number).toMatch(/^BBM-Q-\d{4}-\d{4}$/);
      expect(approved.override_reason).toBe("Launch partner rate for portfolio");

      await db.as(bd, async () => {
        expect(await db.fails(`select public.accept_quotation('${q.id}', '')`)).toMatch(/record how/);
        await db.q(`update public.quotations set status = 'sent' where id = $1`, [q.id]);
        await db.q(`select public.accept_quotation($1, 'Client email 25 Dec')`, [q.id]);
        expect(await db.fails(`update public.quotations set status = 'declined' where id = '${q.id}'`)).toMatch(/not allowed|immutable/);
        expect(await db.fails(`select public.new_quotation_version('${q.id}')`)).toMatch(/change request/);
      });
      const snap = await db.one<{ snapshot: { total: number; terms: string; items: { unit_price: number }[] } }>(`select snapshot from public.quotations where id = $1`, [q.id]);
      expect(snap.snapshot.terms).toBe("50% advance");
      expect(Number(snap.snapshot.items[0].unit_price)).toBe(20000);
    });
  });

  it("accepting one version supersedes another version that was already sent", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      const svc = await service(db, admin);
      const brd = await approvedBrd(db, bd, admin, opp);
      const ids: string[] = [];
      for (let i = 0; i < 2; i++) {
        const q = await db.as(bd, () => db.one<{ id: string }>(`insert into public.quotations (opportunity_id, brd_version_id, version) values ($1, $2, $3) returning id`, [opp, brd, i + 1]));
        await db.as(bd, () => db.q(`insert into public.quotation_items (quotation_id, service_id, name, pricing_model, quantity, unit_price) values ($1, $2, 'Instagram management', 'monthly', 1, 200000)`, [q.id, svc]));
        await db.as(bd, () => db.q(`select public.submit_quotation($1)`, [q.id]));
        await db.as(admin, () => db.q(`select public.decide_quotation($1, true, 'ok')`, [q.id]));
        await db.as(bd, () => db.q(`update public.quotations set status = 'sent' where id = $1`, [q.id]));
        ids.push(q.id);
      }
      await db.as(bd, () => db.q(`select public.accept_quotation($1, 'Signed copy received on WhatsApp')`, [ids[1]]));
      const rows = await db.q<{ id: string; status: string }>(`select id, status from public.quotations where id = any($1::uuid[])`, [ids]);
      expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [ids[0]]: "superseded", [ids[1]]: "accepted" });
    });
  });

  it("a client user and an employee see no sales data", async () => {
    await withDb(async (db) => {
      const { bd, admin, opp } = await setup(db);
      await approvedBrd(db, bd, admin, opp);
      const emp = await db.createUser("employee");
      const clientId = await db.createClient("Acme");
      const cli = await db.createUser("client", { clientId });
      for (const u of [emp, cli]) {
        await db.as(u, async () => {
          expect(await db.q(`select id from public.brd_versions`)).toEqual([]);
          expect(await db.q(`select id from public.opportunities`)).toEqual([]);
          expect(await db.q(`select id from public.services`)).toEqual([]);
        });
      }
    });
  });
});
