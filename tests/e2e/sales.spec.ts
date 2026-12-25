import { expect, test, type Browser, type Page } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const stamp = Date.now().toString().slice(-6);

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
async function session(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signIn(page, email);
  return page;
}

test("sales: service catalogue, discovery, research, BRD approval, quotation approval, PDF and acceptance", async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await session(browser, "owner@bbm.test");
  const bd = await session(browser, "bd@bbm.test");

  // Owner sets up a catalogue service and internal role rate.
  await owner.goto("/settings/services");
  const add = owner.locator("form").filter({ has: owner.getByRole("button", { name: "Add service" }) });
  await add.getByLabel("Code").fill(`smm-${stamp}`);
  await add.getByLabel("Name").fill(`Social media management ${stamp}`);
  await add.getByLabel("Category").fill("Social media");
  await add.getByLabel("Unit").fill("month");
  await add.getByLabel("List price (INR)").fill("40000");
  await add.getByLabel("Task template").fill("Content calendar | strategist | 4\nPost design | designer | 20");
  await add.getByRole("button", { name: "Add service" }).click();
  await expect(owner.getByText(`Social media management ${stamp}`).first()).toBeVisible();
  await owner.getByLabel("Role").fill("designer");
  await owner.getByLabel("Hourly cost (INR)").fill("500");
  await owner.getByRole("button", { name: "Save rate" }).click();
  await expect(owner.getByText("designer: INR 500.00/h")).toBeVisible();

  // BD cannot change the catalogue or see internal costs.
  await bd.goto("/settings/services");
  await expect(bd.getByRole("button", { name: "Add service" })).toHaveCount(0);
  await expect(bd.getByText("Internal hourly cost by role")).toHaveCount(0);

  // BD: create and qualify a lead, then open an opportunity from it.
  await bd.goto("/leads/new");
  await bd.getByLabel("Contact name").fill(`Kavya ${stamp}`);
  await bd.getByLabel("Company").fill(`Kavya Jewels ${stamp}`);
  await bd.getByLabel("Phone").fill(`96${stamp}33`);
  await bd.getByLabel("Requirement").fill("Monthly social media for a jewellery brand");
  await bd.getByLabel("Original source").selectOption("referral");
  await bd.getByRole("button", { name: "Save lead" }).click();
  await bd.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
  for (const c of ["Business fit", "Specific requirement", "Budget", "Decision authority", "Timeline", "Genuine intent", "Agreed next step"]) {
    await bd.getByLabel(c, { exact: true }).check();
  }
  bd.once("dialog", (d) => d.accept());
  await bd.getByRole("button", { name: "Approve as qualified" }).click();
  await expect(bd.getByText(/Qualified on/)).toBeVisible();
  await bd.getByRole("button", { name: "Open opportunity" }).click();
  await bd.waitForURL(/\/sales\/[0-9a-f-]{36}$/);
  const oppUrl = bd.url();

  // Discovery and research.
  await bd.getByLabel("Notes").fill("Wants 12 posts and 4 reels a month; festive campaign in October.");
  await bd.getByRole("button", { name: "Add discovery" }).click();
  await expect(bd.getByText(/^Discovery call ·/)).toBeVisible();
  await bd.getByLabel("Industry").fill("Jewellery retail");
  await bd.getByRole("button", { name: "Save research" }).click();
  await expect(bd.getByText("Research saved.")).toBeVisible();
  await bd.getByLabel("Finding").fill("Instagram has about 2,000 followers");
  await bd.getByLabel("Type").selectOption("verified");
  await bd.getByRole("button", { name: "Add finding" }).click();
  await expect(bd.getByText("A verified fact needs a source link or note.")).toBeVisible();
  await bd.getByLabel("Source note").fill("Seen on their profile during the call");
  await bd.getByRole("button", { name: "Add finding" }).click();
  await expect(bd.getByText("Instagram has about 2,000 followers")).toBeVisible();

  // Quotation is blocked until a BRD is approved.
  await expect(bd.getByText("A quotation can be drafted once a BRD version is approved.")).toBeVisible();

  // BRD draft, submit.
  await bd.getByRole("button", { name: "Start BRD" }).click();
  await bd.waitForURL(/\/sales\/brd\/[0-9a-f-]{36}$/);
  const brdUrl = bd.url();
  await bd.getByRole("button", { name: "Submit for approval" }).click();
  await expect(bd.getByText(/Add objectives, scope and at least one deliverable/)).toBeVisible();
  await bd.getByLabel("Objectives").fill("Grow Instagram reach and enquiries.");
  await bd.getByLabel("Scope", { exact: true }).fill("Monthly social media management on Instagram.");
  await bd.getByRole("button", { name: "Add deliverable" }).click();
  await bd.getByLabel("Deliverable").fill("Static posts");
  await bd.getByLabel("Quantity").fill("12 per month");
  await bd.getByRole("button", { name: "Save BRD" }).click();
  await expect(bd.getByText("BRD saved.")).toBeVisible();
  await bd.getByRole("button", { name: "Submit for approval" }).click();
  await expect(bd.getByText("Waiting for an authorised approver.")).toBeVisible();

  // Owner approves the BRD; it locks.
  await owner.goto(brdUrl);
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByText("This version is locked. Changes need a new version.")).toBeVisible();

  // BD drafts a quotation.
  await bd.goto(oppUrl);
  await bd.getByRole("button", { name: "Draft quotation" }).click();
  await bd.waitForURL(/\/sales\/quotes\/[0-9a-f-]{36}$/);
  const quoteUrl = bd.url();
  await bd.getByLabel("From service catalogue").selectOption({ label: `Social media management ${stamp}` });
  await expect(bd.getByLabel("Unit price (INR)")).toHaveValue(/^40000(\.00)?$/);
  await bd.getByRole("button", { name: "Add line" }).click();
  await expect(bd.getByRole("cell", { name: /Social media management/ })).toBeVisible();
  await bd.getByLabel("Line name").fill("Festive reel");
  await bd.getByLabel("Unit price (INR)").fill("5000");
  await bd.getByLabel(/Complimentary/).check();
  await bd.getByRole("button", { name: "Add line" }).click();
  await expect(bd.getByRole("cell", { name: /Festive reel/ })).toBeVisible();
  await bd.getByLabel("Tax label").fill("GST");
  await bd.getByLabel("Tax %").fill("18");
  await bd.getByRole("button", { name: "Save details" }).click();
  await expect(bd.getByText("Total INR 47,200.00")).toBeVisible();
  await expect(bd.getByTestId("internal-cost-panel")).toHaveCount(0);
  await bd.screenshot({ path: "test-results/quote-bd.png", fullPage: true });
  await bd.getByRole("button", { name: "Submit for approval" }).click();
  await expect(bd.getByText("Waiting for an authorised approver.")).toBeVisible();

  // Owner sees internal costs and approves; a number is assigned.
  await owner.goto(quoteUrl);
  await expect(owner.getByTestId("internal-cost-panel")).toBeVisible();
  await expect(owner.getByTestId("internal-cost-panel").getByText(/Estimated cost INR/)).toBeVisible();
  await owner.screenshot({ path: "test-results/quote-owner.png", fullPage: true });
  await owner.getByRole("button", { name: "Approve" }).click();
  await expect(owner.getByRole("heading", { name: /Quotation BBM-Q-\d{4}-\d{4}/ })).toBeVisible();

  // PDF on the letterhead, generated from stored data.
  const pdf = await bd.request.get(quoteUrl.replace("/sales/quotes/", "/api/sales/quotes/") + "/pdf");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  const anon = await browser.newContext();
  const denied = await anon.request.get(quoteUrl.replace("/sales/quotes/", "/api/sales/quotes/") + "/pdf", { maxRedirects: 0 });
  expect([307, 401]).toContain(denied.status());
  await anon.close();

  // BD marks it sent and records acceptance; the quotation freezes.
  await bd.goto(quoteUrl);
  await bd.getByRole("button", { name: "Mark as sent to client" }).click();
  await expect(bd.getByText("sent", { exact: true })).toBeVisible();
  await bd.getByLabel("Acceptance evidence").fill(`Client accepted by email on ${new Date().toDateString()}`);
  bd.once("dialog", (d) => d.accept());
  await bd.getByRole("button", { name: "Record client acceptance" }).click();
  await expect(bd.getByText(/Accepted and frozen/)).toBeVisible();
  await expect(bd.getByRole("button", { name: "Create new version" })).toHaveCount(0);
  await bd.screenshot({ path: "test-results/quote-accepted.png", fullPage: true });

  await owner.context().close();
  await bd.context().close();
});
