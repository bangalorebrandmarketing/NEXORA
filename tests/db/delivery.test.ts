import { afterAll, describe, expect, it } from "vitest";
import { pool, withDb, type Db } from "./harness";
import { signedAgreement } from "./fixtures";

afterAll(() => pool.end());

/** Active one-time project from the accepted quotation, with a service task template. */
async function activeProject(db: Db) {
  const s = await signedAgreement(db);
  const { admin, client, agreement, q, svc } = s;
  await db.as(admin, () => db.q(`update public.services set task_template = $2::jsonb where id = $1`,
    [svc, JSON.stringify([{ task: "Content calendar", role: "Strategist", hours: 4 }, { task: "Design posts", role: "Designer", hours: 10 }])]));
  const e = (await db.as(admin, () => db.one<{ id: string }>(
    `insert into public.engagements (client_id, quotation_id, type, title, start_date, original_end_date, created_by)
     values ($1, $2, 'one_time', 'Launch campaign', '2027-01-01', '2027-02-28', $3) returning id`, [client, q, admin]))).id;
  await db.as(admin, async () => {
    expect(await db.fails(`insert into public.tasks (engagement_id, title, created_by) values ('${e}', 'Too early', '${admin}')`)).toMatch(/once the engagement is signed/);
    await db.q(`update public.engagements set status = 'commercial_review' where id = $1`, [e]);
    await db.q(`select public.mark_engagement_signed($1, $2)`, [e, agreement]);
    await db.q(`select public.confirm_payment_condition($1, 'UTR advance received')`, [e]);
    await db.q(`select public.activate_engagement($1)`, [e]);
  });
  return { ...s, e };
}

async function person(db: Db, admin: string, kind: "salaried" | "contract", role: "employee" | "project_manager" = "employee") {
  const user = await db.createUser(role);
  const m = (await db.as(admin, () => db.one<{ id: string }>(
    `insert into public.manpower (profile_id, full_name, kind, role_label) values ($1, $2, $3, 'Designer') returning id`, [user, `${kind} person`, kind]))).id;
  return { user, m };
}

describe("delivery and manpower", () => {
  it("generates tasks from the service template once, and dependencies gate starting work", async () => {
    await withDb(async (db) => {
      const { admin, e } = await activeProject(db);
      const n = await db.as(admin, async () => (await db.one<{ n: number }>(`select public.generate_tasks($1) n`, [e])).n);
      expect(n).toBe(2);
      expect(await db.as(admin, async () => (await db.one<{ n: number }>(`select public.generate_tasks($1) n`, [e])).n)).toBe(0);
      const [cal, design] = await db.q<{ id: string; planned_hours: string }>(`select id, planned_hours from public.tasks where engagement_id = $1 order by title`, [e]);
      expect(cal.planned_hours).toBe("4.00");
      await db.as(admin, async () => {
        await db.q(`insert into public.task_dependencies (task_id, depends_on_id) values ($1, $2)`, [design.id, cal.id]);
        expect(await db.fails(`insert into public.task_dependencies (task_id, depends_on_id) values ('${cal.id}', '${design.id}')`)).toMatch(/loop/);
        expect(await db.fails(`update public.tasks set status = 'in_progress' where id = '${design.id}'`)).toMatch(/depends on are not done/);
        expect(await db.fails(`update public.tasks set status = 'blocked' where id = '${cal.id}'`)).toMatch(/blocked_has_reason/);
        await db.q(`update public.tasks set status = 'in_progress' where id = $1`, [cal.id]);
        await db.q(`update public.tasks set status = 'done' where id = $1`, [cal.id]);
        await db.q(`update public.tasks set status = 'in_progress' where id = $1`, [design.id]);
      });
    });
  });

  it("employees see only their own tasks, move status but not details; clients see no tasks", async () => {
    await withDb(async (db) => {
      const { admin, client, e } = await activeProject(db);
      await db.as(admin, () => db.q(`select public.generate_tasks($1)`, [e]));
      const emp = await person(db, admin, "salaried");
      const other = await person(db, admin, "salaried");
      const [t1, t2] = await db.q<{ id: string }>(`select id from public.tasks where engagement_id = $1 order by title`, [e]);
      await db.as(admin, () => db.q(`update public.tasks set assignee_id = $2 where id = $1`, [t1.id, emp.m]));
      await db.as(admin, () => db.q(`update public.tasks set assignee_id = $2 where id = $1`, [t2.id, other.m]));
      await db.as(admin, () => db.q(`insert into public.task_dependencies (task_id, depends_on_id) values ($1, $2)`, [t1.id, t2.id]));
      await db.as(emp.user, async () => {
        expect((await db.q(`select id from public.tasks`)).map((r) => (r as { id: string }).id)).toEqual([t1.id]);
        expect((await db.q(`select * from public.my_tasks()`)).length).toBe(1);
        expect((await db.q(`select 1 from public.engagements`)).length).toBe(0);
        // A dependency assigned to someone else (invisible to this employee) still blocks the start.
        expect(await db.fails(`update public.tasks set status = 'in_progress' where id = '${t1.id}'`)).toMatch(/depends on are not done/);
      });
      await db.as(admin, () => db.q(`update public.tasks set status = 'cancelled' where id = $1`, [t2.id]));
      await db.as(emp.user, async () => {
        await db.q(`update public.tasks set status = 'in_progress' where id = $1`, [t1.id]);
        expect(await db.fails(`update public.tasks set planned_hours = 99 where id = '${t1.id}'`)).toMatch(/project team/);
        expect(await db.fails(`update public.tasks set status = 'cancelled' where id = '${t1.id}'`)).toMatch(/project team/);
        expect(await db.fails(`select public.engagement_cost_summary('${e}')`)).toMatch(/not allowed/);
      });
      const portal = await db.createUser("client", { clientId: client });
      await db.as(portal, async () => { expect((await db.q(`select 1 from public.tasks`)).length).toBe(0); });
    });
  });

  it("timesheets: own entries only, approval by someone else, approved locked; delivery and payable ledgers stay separate", async () => {
    await withDb(async (db) => {
      const { admin, e } = await activeProject(db);
      await db.as(admin, () => db.q(`select public.generate_tasks($1)`, [e]));
      const pm = await person(db, admin, "salaried", "project_manager");
      const sal = await person(db, admin, "salaried");
      const con = await person(db, admin, "contract");
      await db.as(admin, async () => {
        await db.q(`insert into public.manpower_costs (manpower_id, monthly_cost, productive_hours_per_month) values ($1, 60000, 150)`, [sal.m]);
        await db.q(`insert into public.manpower_costs (manpower_id, hourly_rate) values ($1, 500)`, [con.m]);
      });
      const [t1] = await db.q<{ id: string }>(`select id from public.tasks where engagement_id = $1 order by title`, [e]);
      await db.as(admin, () => db.q(`update public.tasks set assignee_id = $2 where id = $1`, [t1.id, sal.m]));
      // The PM is assigned through the engagement they manage.
      await db.as(pm.user, async () => { expect(await db.fails(`select public.decide_timesheet(gen_random_uuid(), true, null)`)).toMatch(/not allowed/); });
      await db.as(admin, () => db.q(`update public.engagements set manager_id = $2 where id = $1`, [e, pm.user]));
      // The contractor is not assigned; they log internal time.
      const salEntry = await db.as(sal.user, async () => {
        expect(await db.fails(`insert into public.timesheet_entries (manpower_id, work_date, hours, category) values ('${con.m}', '2027-01-05', 2, 'internal')`)).toMatch(/row-level security/);
        const id = (await db.one<{ id: string }>(`insert into public.timesheet_entries (manpower_id, work_date, hours, category, task_id) values ($1, '2027-01-05', 6, 'internal', $2) returning id`, [sal.m, t1.id])).id;
        expect(await db.fails(`insert into public.timesheet_entries (manpower_id, work_date, hours, category) values ('${sal.m}', '2027-01-05', 11, 'internal')`)).toMatch(/more than 16/);
        expect(await db.fails(`update public.timesheet_entries set status = 'approved' where id = '${id}'`)).toMatch(/approver/);
        await db.q(`update public.timesheet_entries set status = 'submitted' where id = $1`, [id]);
        expect(await db.fails(`update public.timesheet_entries set hours = 7 where id = '${id}'`)).toMatch(/submitted entry/);
        return id;
      });
      expect((await db.one<{ category: string; engagement_id: string }>(`select category, engagement_id from public.timesheet_entries where id = $1`, [salEntry]))).toEqual({ category: "client_delivery", engagement_id: e });
      const conEntry = await db.as(con.user, async () => {
        const id = (await db.one<{ id: string }>(`insert into public.timesheet_entries (manpower_id, work_date, hours, category, note) values ($1, '2027-01-05', 4, 'internal', 'Asset prep') returning id`, [con.m])).id;
        await db.q(`update public.timesheet_entries set status = 'submitted' where id = $1`, [id]);
        return id;
      });
      await db.as(pm.user, async () => {
        expect(await db.fails(`select public.decide_timesheet('${salEntry}', false, '')`)).toMatch(/say why/);
        await db.q(`select public.decide_timesheet($1, true, null)`, [salEntry]);
        expect(await db.fails(`select public.decide_timesheet('${conEntry}', true, null, 5)`)).toMatch(/between 0 and the hours/);
        await db.q(`select public.decide_timesheet($1, true, 'Agreed 3 payable', 3)`, [conEntry]);
        expect((await db.q(`select 1 from public.payable_hours`)).length).toBe(0); // PM has no people.costs
      });
      const pmEntry = await db.as(pm.user, async () => {
        const id = (await db.one<{ id: string }>(`insert into public.timesheet_entries (manpower_id, work_date, hours, category) values ($1, '2027-01-05', 1, 'admin') returning id`, [pm.m])).id;
        await db.q(`update public.timesheet_entries set status = 'submitted' where id = $1`, [id]);
        expect(await db.fails(`select public.decide_timesheet('${id}', true, null)`)).toMatch(/your own time/);
        return id;
      });
      expect(pmEntry).toBeTruthy();
      await db.as(sal.user, async () => { expect(await db.fails(`update public.timesheet_entries set note = 'x' where id = '${salEntry}'`)).toMatch(/locked/); });
      await db.as(admin, async () => {
        const ph = await db.q<{ hours: string; rate: string; amount: string }>(`select hours, rate, amount from public.payable_hours`);
        expect(ph).toEqual([{ hours: "3.00", rate: "500.00", amount: "1500.00" }]);
        const th = await db.one<{ actual_hours: string }>(`select actual_hours from public.task_hours where task_id = $1`, [t1.id]);
        expect(th.actual_hours).toBe("6.00");
        const c = (await db.one<{ c: { approved_hours: number; cost: number; planned_hours: number } }>(`select public.engagement_cost_summary($1) c`, [e])).c;
        expect(c).toMatchObject({ approved_hours: 6, cost: 2400, planned_hours: 14 });
      });
    });
  });
});
