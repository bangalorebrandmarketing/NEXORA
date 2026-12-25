import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";

afterAll(() => pool.end());

const ALL_YES = JSON.stringify({
  business_fit: true, specific_requirement: true, budget: true, decision_authority: true,
  timeline: true, genuine_intent: true, next_step: true,
});

async function newLead(db: Db, fields: Record<string, unknown> = {}) {
  const f = { contact_name: "Priya", phone_e164: "+919800000001", original_source: "manual", priority: 5, ...fields };
  const cols = Object.keys(f);
  const row = await db.one<{ id: string }>(
    `insert into public.leads (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
    Object.values(f),
  );
  return row.id;
}

describe("lead visibility", () => {
  it("BD users see their own and unassigned leads; admins see all", async () => {
    await withDb(async (db) => {
      const bd1 = await db.createUser("business_development");
      const bd2 = await db.createUser("business_development");
      const admin = await db.createUser("admin");
      const mine = await newLead(db, { owner_id: bd1, phone_e164: "+919800000011" });
      const theirs = await newLead(db, { owner_id: bd2, phone_e164: "+919800000012" });
      const open = await newLead(db, { phone_e164: "+919800000013" });
      const seen = (await db.as(bd1, () => db.q<{ id: string }>(`select id from public.leads`))).map((r) => r.id).sort();
      expect(seen).toEqual([mine, open].sort());
      expect(seen).not.toContain(theirs);
      expect((await db.as(admin, () => db.q(`select id from public.leads`))).length).toBe(3);
      // employees and project managers have no lead access
      const emp = await db.createUser("employee");
      expect(await db.as(emp, () => db.q(`select id from public.leads`))).toEqual([]);
    });
  });

  it("a BD user cannot assign a lead to someone else without leads.assign", async () => {
    await withDb(async (db) => {
      const bd1 = await db.createUser("business_development");
      const bd2 = await db.createUser("business_development");
      await db.as(bd1, async () => {
        expect(await db.fails(
          `insert into public.leads (contact_name, original_source, priority, owner_id) values ('X', 'manual', 5, '${bd2}')`,
        )).toMatch(/row-level security/);
        await db.q(`insert into public.leads (contact_name, original_source, priority, owner_id) values ('X', 'manual', 5, $1)`, [bd1]);
      });
    });
  });

  it("nobody can delete a lead through the API", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const id = await newLead(db);
      await db.as(sa, () => db.q(`delete from public.leads where id = $1`, [id]));
      expect((await db.q(`select id from public.leads where id = $1`, [id])).length).toBe(1);
    });
  });
});

describe("source attribution", () => {
  it("original source and capture time are immutable; priority is separate", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const id = await newLead(db, { original_source: "meta", priority: 2 });
      await db.as(sa, async () => {
        expect(await db.fails(`update public.leads set original_source = 'manual' where id = '${id}'`)).toMatch(/cannot be changed/);
        await db.q(`update public.leads set priority = 1 where id = $1`, [id]);
      });
      const r = await db.one(`select original_source, priority from public.leads where id = $1`, [id]);
      expect(r).toEqual({ original_source: "meta", priority: 1 });
    });
  });
});

describe("calls and follow-ups", () => {
  it("a connected call needs notes; retries need a date and note", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(bd, async () => {
        expect(await db.fails(`insert into public.call_logs (lead_id, user_id, outcome) values ('${lead}', '${bd}', 'connected')`)).toMatch(/connected_needs_notes/);
        expect(await db.fails(`insert into public.call_logs (lead_id, user_id, outcome, notes) values ('${lead}', '${bd}', 'no_answer', 'rang')`)).toMatch(/retry_needs_date_and_note/);
        expect(await db.fails(`insert into public.call_logs (lead_id, user_id, outcome) values ('${lead}', '${bd}', 'call_back_requested')`)).toMatch(/callback_needs_date/);
      });
    });
  });

  it("an answered, interested call persists and the lead stays unqualified", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(bd, async () => {
        await db.q(`insert into public.call_logs (lead_id, user_id, outcome, notes, next_followup_at)
          values ($1, $2, 'interested', 'Wants a website quote', now() + interval '2 days')`, [lead, bd]);
      });
      const l = await db.one<{ status: string; qualified_at: string | null; next_followup_at: string | null; last_activity_at: string | null }>(
        `select status, qualified_at, next_followup_at, last_activity_at from public.leads where id = $1`, [lead]);
      expect(l.status).toBe("interested");
      expect(l.qualified_at).toBeNull();
      expect(l.next_followup_at).not.toBeNull();
      expect(l.last_activity_at).not.toBeNull();
      const f = await db.q(`select status, assigned_to from public.followups where lead_id = $1`, [lead]);
      expect(f).toEqual([{ status: "open", assigned_to: bd }]);
      const kinds = (await db.q<{ kind: string }>(`select kind from public.lead_activities where lead_id = $1 order by created_at`, [lead])).map((r) => r.kind);
      expect(kinds).toEqual(expect.arrayContaining(["created", "call", "status_change"]));
    });
  });

  it("no-answer moves new -> contact attempted; wrong number flags the contact", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(bd, async () => {
        await db.q(`insert into public.call_logs (lead_id, user_id, outcome, notes, next_followup_at) values ($1, $2, 'no_answer', 'No pickup', now() + interval '1 day')`, [lead, bd]);
      });
      expect((await db.one(`select status from public.leads where id = $1`, [lead])).status).toBe("contact_attempted");
      await db.as(bd, () => db.q(`insert into public.call_logs (lead_id, user_id, outcome) values ($1, $2, 'wrong_number')`, [lead, bd]));
      expect((await db.one(`select phone_needs_correction from public.leads where id = $1`, [lead])).phone_needs_correction).toBe(true);
    });
  });

  it("completing a follow-up recalculates the lead's next follow-up", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      const f1 = (await db.one<{ id: string }>(`insert into public.followups (lead_id, assigned_to, due_at) values ($1, $2, now() + interval '1 day') returning id`, [lead, bd])).id;
      await db.q(`insert into public.followups (lead_id, assigned_to, due_at) values ($1, $2, now() + interval '5 days')`, [lead, bd]);
      await db.as(bd, () => db.q(`update public.followups set status = 'completed', completed_at = now(), completed_by = $2 where id = $1`, [f1, bd]));
      const r = await db.one<{ d: number }>(`select extract(day from next_followup_at - now())::int as d from public.leads where id = $1`, [lead]);
      expect(r.d).toBeGreaterThanOrEqual(4);
    });
  });
});

describe("qualification is human-only", () => {
  it("nobody can set qualified directly, even a super admin", async () => {
    await withDb(async (db) => {
      const sa = await db.createUser("super_admin");
      const lead = await newLead(db);
      await db.as(sa, async () => {
        expect(await db.fails(`update public.leads set status = 'qualified' where id = '${lead}'`)).toMatch(/qualification review/);
        expect(await db.fails(`update public.leads set qualified_at = now() where id = '${lead}'`)).toMatch(/qualification review/);
        expect(await db.fails(`update public.leads set status = 'opportunity' where id = '${lead}'`)).toMatch(/qualification review/);
        expect(await db.fails(`insert into public.leads (contact_name, original_source, priority, status) values ('Z', 'manual', 5, 'qualified')`)).toMatch(/cannot start as qualified/);
      });
    });
  });

  it("approval needs every criterion and an authorised reviewer", async () => {
    await withDb(async (db) => {
      const emp = await db.createUser("employee");
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(emp, async () => {
        expect(await db.fails(`select public.submit_qualification_review('${lead}', 'approved', '${ALL_YES}')`)).toMatch(/not authorised/);
      });
      const partial = JSON.stringify({ ...JSON.parse(ALL_YES), budget: false });
      await db.as(bd, async () => {
        expect(await db.fails(`select public.submit_qualification_review('${lead}', 'approved', '${partial}')`)).toMatch(/approval_meets_all_criteria/);
        await db.q(`select public.submit_qualification_review($1, 'approved', $2::jsonb)`, [lead, ALL_YES]);
      });
      const l = await db.one<{ status: string; qualified_by: string }>(`select status, qualified_by from public.leads where id = $1`, [lead]);
      expect(l).toEqual({ status: "qualified", qualified_by: bd });
      const rev = await db.one(`select decision, prior_status, resulting_status, reviewer_id from public.qualification_reviews where lead_id = $1`, [lead]);
      expect(rev).toEqual({ decision: "approved", prior_status: "new", resulting_status: "qualified", reviewer_id: bd });
      expect((await db.q(`select 1 from public.audit_logs where action = 'qualification_approved' and entity_id = $1`, [lead])).length).toBe(1);
    });
  });

  it("rejecting then reopening keeps the full history", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(bd, async () => {
        expect(await db.fails(`select public.submit_qualification_review('${lead}', 'rejected', '{}')`)).toMatch(/reason_for_negative/);
        await db.q(`select public.submit_qualification_review($1, 'rejected', '{}'::jsonb, 'No budget this year')`, [lead]);
        await db.q(`select public.reopen_lead($1, 'Budget approved in new FY')`, [lead]);
      });
      const l = await db.one(`select status, qualified_at, lost_reason from public.leads where id = $1`, [lead]);
      expect(l).toEqual({ status: "connected", qualified_at: null, lost_reason: null });
      const decisions = (await db.q<{ decision: string }>(`select decision from public.qualification_reviews where lead_id = $1 order by created_at`, [lead])).map((r) => r.decision);
      expect(decisions).toEqual(["rejected", "reopened"]);
    });
  });

  it("an opportunity requires an approved qualification", async () => {
    await withDb(async (db) => {
      const bd = await db.createUser("business_development");
      const lead = await newLead(db, { owner_id: bd });
      await db.as(bd, async () => {
        expect(await db.fails(`insert into public.opportunities (lead_id, title, owner_id) values ('${lead}', 'Website', '${bd}')`)).toMatch(/approved by qualification/);
        await db.q(`select public.submit_qualification_review($1, 'approved', $2::jsonb)`, [lead, ALL_YES]);
        await db.q(`insert into public.opportunities (lead_id, title, owner_id) values ($1, 'Website', $2)`, [lead, bd]);
      });
    });
  });
});

describe("duplicates and merge", () => {
  it("a phone match suggests a duplicate and never auto-merges", async () => {
    await withDb(async (db) => {
      const a = await newLead(db, { phone_e164: "+919811111111", original_source: "meta", priority: 2 });
      const b = await newLead(db, { phone_e164: "+919811111111", original_source: "referral", priority: 1, contact_name: "P. Rao" });
      const s = await db.q(`select match_reason, status from public.lead_duplicate_suggestions where lead_id = $1 and candidate_lead_id = $2`, [b, a]);
      expect(s).toEqual([{ match_reason: "phone", status: "open" }]);
      const both = await db.q(`select merged_into_id from public.leads where id in ($1, $2)`, [a, b]);
      expect(both.every((r) => r.merged_into_id === null)).toBe(true);
    });
  });

  it("a human merge keeps both source histories and activity", async () => {
    await withDb(async (db) => {
      const admin = await db.createUser("admin");
      const bd = await db.createUser("business_development");
      const a = await newLead(db, { phone_e164: "+919822222222", original_source: "meta", priority: 2, owner_id: bd });
      const b = await newLead(db, { phone_e164: "+919822222222", original_source: "referral", priority: 1, email: "p@example.test", owner_id: bd });
      await db.q(`insert into public.call_logs (lead_id, user_id, outcome, notes) values ($1, $2, 'connected', 'Spoke briefly')`, [b, bd]);
      await db.as(bd, async () => {
        expect(await db.fails(`select public.merge_leads('${a}', '${b}')`)).toMatch(/not authorised/);
      });
      await db.as(admin, () => db.q(`select public.merge_leads($1, $2, 'Same person')`, [a, b]));
      const survivor = await db.one(`select original_source, email, priority from public.leads where id = $1`, [a]);
      expect(survivor).toEqual({ original_source: "meta", email: "p@example.test", priority: 1 });
      const merged = await db.one(`select status, merged_into_id, original_source from public.leads where id = $1`, [b]);
      expect(merged).toEqual({ status: "archived", merged_into_id: a, original_source: "referral" });
      expect((await db.q(`select 1 from public.call_logs where lead_id = $1`, [a])).length).toBe(1);
      const m = await db.one<{ merged_snapshot: { original_source: string } }>(`select merged_snapshot from public.lead_merges where survivor_id = $1`, [a]);
      expect(m.merged_snapshot.original_source).toBe("referral");
      expect((await db.q(`select status from public.lead_duplicate_suggestions where status = 'merged'`)).length).toBe(1);
    });
  });
});
