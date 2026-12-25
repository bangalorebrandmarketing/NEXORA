import { expect, test, type Page } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const stamp = Date.now().toString().slice(-6);

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("unauthenticated users are sent to sign in", async ({ page }) => {
  await page.goto("/leads");
  await expect(page).toHaveURL(/\/login\?next=%2Fleads/);
});

test("wrong password is refused with a generic message", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("bd@bbm.test");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/Email or password is incorrect/)).toBeVisible();
});

test("BD: capture a lead, log a call, follow up, qualify", async ({ page }) => {
  await signIn(page, "bd@bbm.test");
  await page.getByRole("link", { name: "Lead inbox" }).first().click();
  await page.getByRole("link", { name: "New lead" }).click();
  await page.getByLabel("Contact name").fill(`Meera ${stamp}`);
  await page.getByLabel("Company").fill(`Meera Silks ${stamp}`);
  await page.getByLabel("Phone").fill(`98${stamp}11`);
  await page.getByLabel("Requirement").fill("Instagram management for a saree store");
  await page.getByLabel("Original source").selectOption("referral");
  await page.getByRole("button", { name: "Save lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Source: referral")).toBeVisible();
  await expect(page.getByText("Priority 1", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/lead-detail.png", fullPage: true });

  // Call outcome dialog: interested needs notes; stays open on error.
  await page.getByRole("button", { name: "Log call outcome" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Outcome").selectOption("interested");
  await dialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Notes are required|fix the highlighted/).first()).toBeVisible();
  await dialog.getByLabel(/Notes/).fill("Wants 12 posts and 4 reels a month. Budget discussion next week.");
  const tomorrow = new Date(Date.now() + 86_400_000 + 330 * 60_000).toISOString().slice(0, 16);
  await dialog.getByLabel(/Next follow-up/).fill(tomorrow);
  await page.screenshot({ path: "test-results/call-dialog.png" });
  await dialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Interested / potential").first()).toBeVisible();
  await expect(page.getByText("Wants 12 posts and 4 reels").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/Follow-up after call: interested/)).toBeVisible();
  await expect(page.getByText("Not qualified").or(page.getByRole("button", { name: "Approve as qualified" }))).toBeVisible();

  // Qualification: approve stays disabled until every criterion is ticked.
  const approve = page.getByRole("button", { name: "Approve as qualified" });
  await expect(approve).toBeDisabled();
  for (const c of ["Business fit", "Specific requirement", "Budget", "Decision authority", "Timeline", "Genuine intent", "Agreed next step"]) {
    await page.getByLabel(c, { exact: true }).check();
  }
  page.once("dialog", (d) => d.accept());
  await approve.click();
  await expect(page.getByText(/Qualified on/)).toBeVisible();
  await page.screenshot({ path: "test-results/lead-qualified.png", fullPage: true });
});

test("BD: CSV import with mapping, duplicates and report", async ({ page }) => {
  await signIn(page, "bd@bbm.test");
  await page.goto("/leads/import");
  const csv = `Name,Mobile,Company\nAsha ${stamp},97${stamp}22,Asha Bakes\nAsha again,97${stamp}22,Asha Bakes 2\nNo Contact,,\n`;
  await page.getByLabel("File (.csv or .xlsx)").setInputFiles({ name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByText("3 data rows found")).toBeVisible();
  await page.getByRole("button", { name: "Validate and preview" }).click();
  await expect(page.getByText("2 ready")).toBeVisible();
  await expect(page.getByText(/1 possible duplicates/)).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText(/Import finished: 2 created, 0 updated, 1 skipped, 0 with errors/)).toBeVisible();
  await page.screenshot({ path: "test-results/import-done.png", fullPage: true });
});

test("BD cannot open admin settings; owner can", async ({ page }) => {
  await signIn(page, "bd@bbm.test");
  await page.goto("/settings/users");
  await expect(page).toHaveURL(/denied=users.read/);
  await expect(page.getByText("You do not have access to that page.")).toBeVisible();
  await page.locator("button:visible", { hasText: "Sign out" }).first().click();
  await page.waitForURL(/\/login/);

  await signIn(page, "owner@bbm.test");
  await page.goto("/settings/users");
  await expect(page.getByText("bd@bbm.test")).toBeVisible();
  await page.goto("/settings/audit");
  await expect(page.getByText("qualification_approved").first()).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("Leads captured by source, last 30 days")).toBeVisible();
  await page.screenshot({ path: "test-results/dashboard.png", fullPage: true });
});

test("mobile: lead inbox and calendar work on a phone-sized screen", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await signIn(page, "bd@bbm.test");
  await page.getByRole("navigation", { name: "Quick" }).getByRole("link", { name: "Follow-ups" }).click();
  await expect(page.getByRole("heading", { name: "Follow-up calendar" })).toBeVisible();
  await page.getByRole("link", { name: "Next 7 days" }).click();
  await expect(page.getByText(/Meera/).first()).toBeVisible();
  await page.screenshot({ path: "test-results/mobile-calendar.png", fullPage: true });
  // Every section is one tap away through Menu, which closes again after navigating.
  await page.getByRole("button", { name: "Menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("link", { name: "Lead inbox" }).click();
  await expect(page.getByRole("heading", { name: "Lead inbox" })).toBeVisible();
  await expect(menu).toBeHidden();
  await ctx.close();
});
