import { expect, test, type Browser } from "@playwright/test";
import { Client } from "pg";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const DB = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54322/nexora_e2e";
const stamp = Date.now().toString().slice(-6);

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

/** Precondition only: a client with billing details and an active one-time engagement (no quotation, so lines are added by hand). */
async function seed() {
  if (!/nexora_e2e/.test(DB)) throw new Error("E2E_DATABASE_URL must point at nexora_e2e");
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    await db.query("begin");
    const client = (await db.query(`insert into public.clients (display_name, legal_name, billing_address) values ($1, $1, '1 Test Street, Bengaluru') returning id`, [`Billing Test Co ${stamp}`])).rows[0].id as string;
    const eng = (await db.query(`insert into public.engagements (client_id, type, title, start_date, original_end_date) values ($1, 'one_time', $2, current_date, current_date + 30) returning id`, [client, `Brand film ${stamp}`])).rows[0].id as string;
    await db.query(`select set_config('nexora.engagement_rpc', $1, true)`, [eng]);
    await db.query(`update public.engagements set status = 'active' where id = $1`, [eng]);
    await db.query("commit");
    return { client, eng };
  } finally { await db.end(); }
}

test("finance and communications: invoice issue, evidence-based payment, approval-gated email", async ({ browser }) => {
  test.setTimeout(120_000);
  const { client, eng } = await seed();
  const owner = await session(browser, "owner@bbm.test");

  // Draft an invoice from the engagement, add a line, issue it.
  await owner.goto(`/engagements/${eng}`);
  await owner.getByRole("button", { name: "Draft invoice from the accepted quotation" }).click();
  await owner.waitForURL(/\/finance\/invoices\//);
  await owner.getByLabel("Description").fill("Brand film: script and shoot");
  await owner.getByLabel("Rate (INR)").fill("50000");
  await owner.getByRole("button", { name: "Add line" }).click();
  await expect(owner.getByTestId("invoice-total")).toContainText("50,000");
  await owner.getByRole("button", { name: "Issue invoice" }).click();
  await expect(owner.getByRole("heading", { name: /Invoice BBM\/\d\d-\d\d\/\d{4}/ })).toBeVisible();
  await expect(owner.getByLabel("Description")).toHaveCount(0); // locked after issue
  const invoiceUrl = owner.url();

  // Payment recorded with evidence, partially applied.
  await owner.getByLabel("Amount received (INR)").fill("20000");
  await owner.getByLabel("Reference (UTR, cheque no.)").fill(`UTR${stamp}`);
  await owner.getByLabel("Evidence").fill("HDFC statement line, today");
  await owner.getByLabel("Amount to apply (INR)").fill("20000");
  await owner.getByRole("button", { name: "Record payment" }).click();
  await expect(owner.getByTestId("invoice-balance")).toContainText("30,000");
  await expect(owner.getByText("partially paid").first()).toBeVisible();
  const resp = await owner.request.get(invoiceUrl.replace("/finance/invoices/", "/api/finance/invoices/") + "/pdf");
  expect(resp.headers()["content-type"]).toBe("application/pdf");

  // Email with the invoice attached goes through approval; an edit after approval voids it.
  await owner.goto(`/communications/new?client=${client}`);
  await owner.getByLabel("To", { exact: true }).fill(`accounts.${stamp}@example.test`);
  await owner.getByLabel("Subject").fill(`Invoice for brand film ${stamp}`);
  await owner.getByLabel("Message").fill("Dear team, please find the invoice attached.");
  await owner.getByRole("button", { name: "Save draft" }).click();
  await owner.waitForURL(/\/communications\/[0-9a-f-]{36}$/);
  await owner.getByLabel("Attach a document").selectOption({ index: 0 }); // the only attachable document: the issued invoice
  await owner.getByRole("button", { name: "Attach" }).click();
  await expect(owner.getByTestId("attachment")).toContainText("Invoice BBM/");
  await owner.getByRole("button", { name: "Submit for approval" }).click();
  await owner.getByRole("button", { name: "Approve this version" }).click();
  await expect(owner.getByText(/^Approved by/)).toBeVisible();
  await owner.getByLabel("Message").fill("Dear team, please find the invoice attached. Thank you.");
  await owner.getByRole("button", { name: "Save changes" }).click();
  await expect(owner.getByText("draft", { exact: true })).toBeVisible();
  await owner.getByRole("button", { name: "Submit for approval" }).click();
  await owner.getByRole("button", { name: "Approve this version" }).click();
  await owner.getByRole("button", { name: "Send approved email" }).click();
  await expect(owner.getByText(/Awaiting credentials \(.*GMAIL_REFRESH_TOKEN.*\)\. Nothing was sent\./).first()).toBeVisible();
  await owner.reload();
  await expect(owner.getByText("approved", { exact: true })).toBeVisible();
  await expect(owner.getByText(/gmail awaiting credentials/)).toBeVisible();

  // The list shows it waiting; finance overview lists the invoice as open.
  await owner.goto("/finance?status=open");
  await expect(owner.getByTestId("invoice-row").filter({ hasText: `Billing Test Co ${stamp}` })).toBeVisible();
  await owner.goto("/notifications");
  await owner.getByRole("button", { name: "Check now" }).click();
  await expect(owner.getByText("Checked.")).toBeVisible();
});
