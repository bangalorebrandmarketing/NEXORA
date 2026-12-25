import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const DB = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54322/nexora_e2e";
const stamp = Date.now().toString().slice(-6) + Math.floor(Math.random() * 90 + 10);

async function session(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return page;
}

/** Precondition only: one lead with a stated requirement. */
async function seedLead() {
  if (!/nexora_e2e/.test(DB)) throw new Error("E2E_DATABASE_URL must point at nexora_e2e");
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    return (await db.query(`insert into public.leads (contact_name, company_name, requirement, original_source, priority) values ($1, $2, 'Instagram growth for a bakery', 'referral', 1) returning id`,
      [`Referred Person ${stamp}`, `Referred Co ${stamp}`])).rows[0].id as string;
  } finally { await db.end(); }
}

test("AI gateway stays honest without credentials, referrals attribute once, reports and the installable app work", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const lead = await seedLead();
  const owner = await session(browser, "owner@bbm.test");

  // AI settings: no provider configured locally, so it says so; nothing claims a live connection.
  await owner.goto("/settings/ai");
  await expect(owner.getByText("Ollama (default, self-hosted):")).toBeVisible();
  await expect(owner.getByText("awaiting credentials").first()).toBeVisible();
  await owner.getByRole("button", { name: "Test Ollama connection" }).click();
  await expect(owner.getByText(/Awaiting credentials: OLLAMA_BASE_URL and OLLAMA_MODEL are not set/)).toBeVisible();

  // Lead page: asking for a summary records the request as awaiting credentials and produces no invented text.
  await owner.goto(`/leads/${lead}`);
  const panel = owner.getByTestId("ai-panel");
  await panel.getByRole("button", { name: "Summarise and suggest a next step" }).click();
  await expect(panel.getByTestId("ai-result").first()).toContainText("awaiting credentials");
  await expect(panel.getByTestId("ai-result").first()).toContainText(/Nothing was sent/);
  await panel.getByRole("button", { name: "Draft an email" }).click();
  await expect(panel.getByText("Say what the email should do.")).toBeVisible();

  // Referral partner, attribution from the lead page, and duplicate attribution refused.
  await owner.goto("/referrals");
  const code = `E2E-${stamp}`;
  await owner.getByLabel("Code").fill(code);
  await owner.getByLabel("Name", { exact: true }).fill(`Partner ${stamp}`);
  await owner.getByRole("button", { name: "Add partner" }).click();
  await expect(owner.getByTestId("partner-row").filter({ hasText: code })).toBeVisible();
  await owner.goto(`/leads/${lead}`);
  const ref = owner.getByTestId("lead-referral");
  await ref.getByLabel("Referral partner code").fill(code.toLowerCase());
  await ref.getByRole("button", { name: "Attribute" }).click();
  await expect(ref.getByText(`Referred by Partner ${stamp}`)).toBeVisible();
  await owner.goto("/referrals");
  const row = owner.getByTestId("referral-row").filter({ hasText: `Referred Co ${stamp}` });
  await expect(row).toContainText("referred");
  await row.getByRole("button", { name: "Release conversion reward" }).click();
  await expect(row.getByText("The referred lead has not become a client yet.")).toBeVisible();

  // Reports: sections render with actual/estimated labels.
  await owner.goto("/reports");
  await expect(owner.getByTestId("report-executive")).toContainText("Leads captured");
  await expect(owner.getByTestId("report-projects")).toContainText("planned hours estimated");
  await expect(owner.getByTestId("report-marketing")).toContainText("Ad spend is not connected");
  await expect(owner.getByTestId("report-referrals")).toContainText(`Partner ${stamp} (${code})`);

  // Employees see neither reports nor the AI assistant.
  const emp = await session(browser, "employee@bbm.test");
  await emp.goto("/reports");
  await expect(emp).toHaveURL(/denied=reports.read/);

  // Installable app: manifest, icons, offline page and service worker are public; the worker never caches pages.
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const p of ["/icons/icon-192.png", "/icons/maskable-512.png", "/offline.html"]) expect((await request.get(p, { maxRedirects: 0 })).status()).toBe(200);
  const sw = await (await request.get("/sw.js", { maxRedirects: 0 })).text();
  expect(sw).toContain("never cached");
  // Scheduler route is reachable without a session but refuses without the secret.
  expect([401, 503]).toContain((await request.get("/api/cron/notifications", { maxRedirects: 0 })).status());
});
