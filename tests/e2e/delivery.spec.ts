import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const DB = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54322/nexora_e2e";
const stamp = Date.now().toString().slice(-6);

/** The day in the last 20 with the least time already logged by this person (read-only query). */
async function quietDay(email: string) {
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    const r = await db.query(
      `select d::date::text as day from generate_series(current_date - 19, current_date, interval '1 day') d
       left join (select t.work_date, sum(t.hours) h from public.timesheet_entries t join public.manpower m on m.id = t.manpower_id
                  join public.profiles p on p.id = m.profile_id where p.email = $1 group by 1) x on x.work_date = d::date
       order by coalesce(x.h, 0), d desc limit 1`, [email]);
    return r.rows[0].day as string;
  } finally { await db.end(); }
}

async function session(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}

/** Precondition only: an active one-time engagement managed by the PM (the sales → engagement path is covered in sales.spec). */
async function seedActiveProject() {
  if (!/nexora_e2e/.test(DB)) throw new Error("E2E_DATABASE_URL must point at nexora_e2e");
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    await db.query("begin");
    const pm = (await db.query(`select id from public.profiles where email = 'pm@bbm.test'`)).rows[0].id as string;
    const client = (await db.query(`insert into public.clients (display_name, legal_name) values ($1, $1) returning id`, [`Delivery Test Co ${stamp}`])).rows[0].id as string;
    const eng = (await db.query(`insert into public.engagements (client_id, type, title, start_date, original_end_date) values ($1, 'one_time', $2, current_date, current_date + 30) returning id`, [client, `Website refresh ${stamp}`])).rows[0].id as string;
    await db.query(`select set_config('nexora.engagement_rpc', $1, true)`, [eng]);
    await db.query(`update public.engagements set status = 'active', manager_id = $2 where id = $1`, [eng, pm]);
    await db.query("commit");
    return eng;
  } finally { await db.end(); }
}

test("delivery: people, tasks with dependencies, employee work, timesheet approval, restricted cost", async ({ browser }) => {
  test.setTimeout(120_000);
  const eng = await seedActiveProject();
  const owner = await session(browser, "owner@bbm.test");
  const emp = await session(browser, "employee@bbm.test");
  const pm = await session(browser, "pm@bbm.test");

  // Owner links logins to team members and sets the contractor's rate (restricted).
  await owner.goto("/people");
  const ravi = "Ravi Designer";
  const addPerson = async (name: string, login: string, contract: boolean) => {
    if (!(await owner.getByLabel("Login").locator("option", { hasText: login }).count())) return; // already linked by an earlier run
    await owner.getByLabel("Full name").fill(name);
    await owner.getByLabel("Type", { exact: true }).selectOption(contract ? "contract" : "salaried");
    await owner.getByLabel("Role", { exact: true }).fill(contract ? "Designer" : "Project manager");
    await owner.getByLabel("Login").selectOption({ label: `${name} (${login})` });
    await owner.getByRole("button", { name: "Add team member" }).click();
    await expect(owner.getByTestId("person").filter({ hasText: name })).toBeVisible();
  };
  await addPerson(ravi, "employee@bbm.test", true);
  await addPerson("Meera PM", "pm@bbm.test", false);
  const row = owner.getByTestId("person").filter({ hasText: ravi });
  await row.getByLabel("Hourly rate (INR)").fill("500");
  await row.getByRole("button", { name: "Save cost" }).click();
  await expect(row.getByText("Saved.")).toBeVisible();

  // Owner plans two tasks; design depends on copy.
  await owner.goto(`/engagements/${eng}`);
  const addTask = async (title: string, assignee?: string) => {
    const details = owner.locator("details").filter({ hasText: "Add a task" });
    if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
    await owner.getByLabel("Task title").fill(title);
    if (assignee) await owner.locator("form").filter({ has: owner.getByRole("button", { name: "Add task" }) }).getByLabel("Assignee").selectOption({ label: assignee });
    await owner.getByLabel("Planned hours").fill("6");
    await owner.getByRole("button", { name: "Add task" }).click();
    await expect(owner.locator(`[data-task="${title}"]`)).toBeVisible();
  };
  await addTask("Write page copy");
  await addTask("Design homepage", ravi);
  const design = owner.locator('[data-task="Design homepage"]');
  await design.getByLabel("Depends on").selectOption({ label: "Write page copy" });
  await design.getByRole("button", { name: "Add dependency" }).click();
  await expect(design.getByText("After: Write page copy")).toBeVisible();

  // Employee sees only their task; cannot start before the dependency is done.
  await emp.goto("/work");
  const mine = emp.getByTestId("my-task").filter({ hasText: `Website refresh ${stamp}` });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("Design homepage");
  await expect(emp.getByTestId("my-task").filter({ hasText: "Write page copy" })).toHaveCount(0);
  await expect(emp.getByRole("link", { name: "People" })).toHaveCount(0);
  await mine.getByLabel("Task status").selectOption("in_progress");
  await mine.getByRole("button", { name: "Update" }).click();
  await expect(mine.getByText(/depends on are not done/)).toBeVisible();
  const copy = owner.locator('[data-task="Write page copy"]');
  await copy.getByLabel("Task status").selectOption("done");
  await copy.getByRole("button", { name: "Update" }).click();
  await expect(copy.getByRole("button", { name: "Update" })).toBeDisabled();
  await owner.reload();
  await expect(copy.getByLabel("Task status")).toHaveValue("done");
  await mine.getByRole("button", { name: "Update" }).click();
  await expect(mine.getByText(/depends on are not done/)).toHaveCount(0);
  await emp.reload();
  await expect(mine.getByLabel("Task status")).toHaveValue("in_progress");

  // Employee logs and submits time; the PM approves with fewer payable hours.
  await emp.goto("/timesheets");
  // Repeat runs accumulate hours: pick the day in the visible 3-week window with the fewest hours logged (16-hour daily cap).
  await emp.getByLabel("Date").fill(await quietDay("employee@bbm.test"));
  await emp.getByLabel("Hours").fill("5");
  await emp.getByLabel("Task").selectOption({ label: `Delivery Test Co ${stamp}: Design homepage` });
  await emp.getByLabel("What you did").fill(`Homepage layout ${stamp}`);
  await emp.getByRole("button", { name: "Add time" }).click();
  await expect(emp.getByTestId("entry").filter({ hasText: `Homepage layout ${stamp}` })).toContainText("draft");
  await emp.getByRole("button", { name: /Submit 1 entry/ }).click();
  await expect(emp.getByTestId("entry").filter({ hasText: `Homepage layout ${stamp}` })).toContainText("submitted");

  await pm.goto("/timesheets");
  const ap = pm.getByTestId("approval").filter({ hasText: `Homepage layout ${stamp}` });
  await ap.getByLabel("Payable hours").fill("4");
  await ap.getByRole("button", { name: "Approve" }).click();
  await expect(ap).toHaveCount(0);
  await pm.goto(`/engagements/${eng}`);
  await expect(pm.locator('[data-task="Design homepage"]')).toContainText("5 of 6 h");
  await expect(pm.getByTestId("internal-cost")).toHaveCount(0); // PM has no cost access

  // Owner sees delivery hours (5) and cost at the contract rate.
  await owner.reload();
  const cost = owner.getByTestId("internal-cost");
  await expect(cost).toContainText("approved 5 h");
  await expect(cost).toContainText("2,500");
  await owner.screenshot({ path: "test-results/delivery.png", fullPage: true });
  await emp.goto("/timesheets");
  await expect(emp.getByTestId("entry").filter({ hasText: `Homepage layout ${stamp}` })).toContainText("approved");

  for (const p of [owner, emp, pm]) await p.context().close();
});
