import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxFor, makeUser, pg } from "./helpers";
import {
  createLead, listLeads, getLead, logCall, listFollowups, submitQualification, setLeadStatus,
  completeFollowup, rescheduleFollowup, mergeLeads, listOpenDuplicates, reopenLead,
} from "@/server/crm/leads";
import { startImport, previewImport, setImportRowAction, commitImport, importErrorReport } from "@/server/crm/imports";
import { AppError } from "@/lib/result";

afterAll(() => pg.end());

const yes = { business_fit: true, specific_requirement: true, budget: true, decision_authority: true, timeline: true, genuine_intent: true, next_step: true };
const uniqPhone = () => `98${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

describe("lead capture (manual)", () => {
  it("normalises the phone, applies the source's default priority and keeps the source", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const phone = uniqPhone();
    const { id } = await createLead(bd, { contact_name: "Anil", phone: `0${phone}`, source: "referral", tags: [], consent_marketing: false, default_country: "IN" });
    const { lead } = await getLead(bd, id);
    expect(lead.phone_e164).toBe(`+91${phone}`);
    expect(lead.priority).toBe(1);
    expect(lead.original_source).toBe("referral");
    expect(lead.status).toBe("new");
  });

  it("flags a possible duplicate on the same phone without merging", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const phone = uniqPhone();
    await createLead(bd, { contact_name: "A", phone, source: "meta", tags: [], consent_marketing: false, default_country: "IN" });
    const second = await createLead(bd, { contact_name: "B", phone: `+91 ${phone}`, source: "website", tags: [], consent_marketing: false, default_country: "IN" });
    expect(second.possibleDuplicates).toHaveLength(1);
    expect(second.possibleDuplicates[0].match_reason).toBe("phone");
  });

  it("refuses lead creation for an employee (server check and RLS)", async () => {
    const emp = await ctxFor(await makeUser("employee"));
    await expect(createLead(emp, { contact_name: "X", source: "manual", tags: [], consent_marketing: false, default_country: "IN" }))
      .rejects.toMatchObject({ code: "forbidden" });
    // Even bypassing the server check, the database refuses it.
    const res = await emp.supabase.from("leads").insert({ contact_name: "X", original_source: "manual", priority: 5 });
    expect(res.error?.code).toBe("42501");
  });

  it("lists with filters and pagination", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const tag = randomUUID().slice(0, 6);
    for (let i = 0; i < 3; i++) {
      await createLead(bd, { company_name: `Co ${tag} ${i}`, source: "google", owner_id: bd.user.id, tags: [], consent_marketing: false, default_country: "IN" });
    }
    const page = await listLeads(bd, { q: tag, owner: "me", pageSize: 5 });
    expect(page.total).toBe(3);
    expect(page.rows.every((r) => r.original_source === "google")).toBe(true);
  });
});

describe("calls, follow-ups and qualification", () => {
  it("logs a call idempotently and never qualifies the lead", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const { id } = await createLead(bd, { contact_name: "Call me", phone: uniqPhone(), source: "manual", owner_id: bd.user.id, tags: [], consent_marketing: false, default_country: "IN" });
    const crid = randomUUID();
    const tomorrow = new Date(Date.now() + 86_400_000);
    const a = await logCall(bd, { lead_id: id, outcome: "connected", notes: "Discussed SEO", next_followup_at: tomorrow, client_request_id: crid });
    const b = await logCall(bd, { lead_id: id, outcome: "connected", notes: "Discussed SEO", next_followup_at: tomorrow, client_request_id: crid });
    expect(b.id).toBe(a.id);
    expect(b.duplicate).toBe(true);
    const detail = await getLead(bd, id);
    expect(detail.calls).toHaveLength(1);
    expect(detail.lead.status).toBe("connected");
    expect(detail.lead.qualified_at).toBeNull();
    expect(detail.followups.filter((f) => f.status === "open")).toHaveLength(1);
  });

  it("rejects call outcomes missing required fields before hitting the database", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    await expect(logCall(bd, { lead_id: randomUUID(), outcome: "busy", client_request_id: randomUUID() })).rejects.toThrow();
  });

  it("shows overdue and today's follow-ups from stored dates", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const { id } = await createLead(bd, { contact_name: "F", source: "manual", owner_id: bd.user.id, tags: [], consent_marketing: false, default_country: "IN" });
    await pg.query(`insert into public.followups (lead_id, assigned_to, due_at, note) values ($1, $2, now() - interval '2 hours', 'overdue one')`, [id, bd.user.id]);
    const overdue = await listFollowups(bd, "overdue", { mine: true });
    expect(overdue.map((f) => f.note)).toContain("overdue one");
    const f = overdue.find((x) => x.note === "overdue one")!;
    const moved = await rescheduleFollowup(bd, f.id, new Date(Date.now() + 3 * 86_400_000));
    const upcoming = await listFollowups(bd, "upcoming", { mine: true });
    expect(upcoming.map((x) => x.id)).toContain(moved.id);
    await completeFollowup(bd, moved.id, "Done");
    const done = await listFollowups(bd, "completed", { mine: true });
    expect(done.map((x) => x.id)).toContain(moved.id);
  });

  it("requires a human review for qualified and later statuses", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const { id } = await createLead(bd, { contact_name: "Q", source: "manual", owner_id: bd.user.id, tags: [], consent_marketing: false, default_country: "IN" });
    await expect(setLeadStatus(bd, id, "qualified")).rejects.toBeInstanceOf(AppError);
    await expect(setLeadStatus(bd, id, "opportunity")).rejects.toMatchObject({ code: "rule_violation" });
    await expect(submitQualification(bd, { lead_id: id, decision: "approved", criteria: { ...yes, budget: false } })).rejects.toMatchObject({ code: "rule_violation" });
    await submitQualification(bd, { lead_id: id, decision: "approved", criteria: yes });
    await setLeadStatus(bd, id, "discovery_scheduled");
    const { lead, reviews } = await getLead(bd, id);
    expect(lead.status).toBe("discovery_scheduled");
    expect(reviews).toHaveLength(1);
  });

  it("lost needs a reason; reopening keeps history", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const { id } = await createLead(bd, { contact_name: "L", source: "manual", owner_id: bd.user.id, tags: [], consent_marketing: false, default_country: "IN" });
    await expect(setLeadStatus(bd, id, "lost")).rejects.toMatchObject({ code: "validation" });
    await setLeadStatus(bd, id, "lost", "Chose another agency");
    await reopenLead(bd, id, "Came back");
    const { lead, activities } = await getLead(bd, id);
    expect(lead.status).toBe("connected");
    expect(activities.filter((a) => a.kind === "status_change").length).toBeGreaterThanOrEqual(2);
  });
});

describe("CSV import", () => {
  it("maps, previews, flags duplicates, imports and reports errors", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const existingPhone = uniqPhone();
    const { id: existingId } = await createLead(bd, { contact_name: "Existing", phone: existingPhone, source: "manual", tags: [], consent_marketing: false, default_country: "IN" });
    const p1 = uniqPhone(), p2 = uniqPhone();
    const csv = [
      "Name,Mobile,Email,Company,City",
      `Ravi,${p1},ravi@example.test,Ravi Foods,Bengaluru`,
      `Dup In File,${p1},,Same Phone Co,Mysuru`,
      `Matches Existing,${existingPhone},matches@example.test,,`,
      `Bad Email,${p2},not-an-email,,`,
      `,,,,`,
      `Only Company,,,Lonely Pvt Ltd,`,
    ].join("\n");
    const started = await startImport(bd, { name: "leads.csv", type: "text/csv", bytes: new TextEncoder().encode(csv).buffer as ArrayBuffer }, "import");
    expect(started.totalRows).toBe(5); // fully empty row dropped
    expect(started.suggestedMapping).toMatchObject({ contact_name: "Name", phone: "Mobile", email: "Email", company_name: "Company", location: "City" });

    const preview = await previewImport(bd, started.batchId, started.suggestedMapping);
    expect(preview).toMatchObject({ total: 5, ready: 2, duplicates: 2, errors: 1 });

    // Fill blanks on the existing lead from the matching row.
    await setImportRowAction(bd, started.batchId, 3, "update");
    const result = await commitImport(bd, started.batchId);
    expect(result).toEqual({ created: 2, updated: 1, skipped: 1, errors: 1 });

    await expect(commitImport(bd, started.batchId)).rejects.toMatchObject({ code: "rule_violation" });

    const { lead } = await getLead(bd, existingId);
    expect(lead.email).toBe("matches@example.test");
    expect(lead.original_source).toBe("manual");

    const report = await importErrorReport(bd, started.batchId);
    expect(report.csv).toContain("not-an-email");
    expect(report.csv).toContain("Dup In File");
    expect(report.csv).not.toContain("Ravi Foods");

    // Rows that became or filled a lead are not kept twice; only skipped and failed rows stay for the report.
    const staged = await pg.query(`select result, count(*)::int n from public.lead_import_rows where batch_id = $1 group by 1 order by 1`, [started.batchId]);
    expect(staged.rows).toEqual([{ result: "error", n: 1 }, { result: "skipped", n: 1 }]);

    const imported = await pg.query(`select original_source, import_batch_id from public.leads where company_name = 'Ravi Foods'`);
    expect(imported.rows[0]).toEqual({ original_source: "import", import_batch_id: started.batchId });
  });
});

describe("duplicate review and merge", () => {
  it("only users with leads.merge can merge; histories are kept", async () => {
    const admin = await ctxFor(await makeUser("admin"));
    const bd = await ctxFor(await makeUser("business_development"));
    const phone = uniqPhone();
    const a = await createLead(admin, { contact_name: "Meta lead", phone, source: "meta", tags: [], consent_marketing: false, default_country: "IN" });
    const b = await createLead(admin, { contact_name: "Ref lead", phone, source: "referral", email: "ref@example.test", tags: [], consent_marketing: false, default_country: "IN" });
    const open = await listOpenDuplicates(admin);
    expect(open.some((d) => [d.lead.id, d.candidate.id].includes(a.id))).toBe(true);
    await expect(mergeLeads(bd, a.id, b.id)).rejects.toMatchObject({ code: "forbidden" });
    await mergeLeads(admin, a.id, b.id, "same person");
    const { lead, activities } = await getLead(admin, a.id);
    expect(lead.original_source).toBe("meta");
    expect(lead.email).toBe("ref@example.test");
    expect(activities.some((x) => x.kind === "merge" && (x.metadata as { merged_source?: string }).merged_source === "referral")).toBe(true);
  });
});
