import { resetSignInLimiter } from "./global-setup";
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

test.beforeAll(resetSignInLimiter);

test("sales to active retainer: catalogue, discovery, research, BRD, quotation, PDF, client, onboarding, MOU, signature, engagement", async ({ browser }) => {
  test.setTimeout(300_000);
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

  // Owner adds BBM's MOU wording as a template and activates it.
  await owner.goto("/settings/templates");
  await owner.getByLabel("Template name").fill(`Standard MOU ${stamp}`);
  await owner.getByLabel("Template text").fill("## Parties\nThis MOU is between {{org.legal_name}} and {{client.legal_name}}, signed for the client by {{signatory.name}}.\n\n## Fees\n{{quotation.items}}\nTotal: {{quotation.total}}");
  await owner.getByRole("button", { name: "Save template draft" }).click();
  await expect(owner.getByText(`MOU: Standard MOU ${stamp}`)).toBeVisible();
  owner.once("dialog", (d) => d.accept());
  await owner.locator("div").filter({ hasText: `MOU: Standard MOU ${stamp}` }).getByRole("button", { name: "Activate" }).last().click();
  await expect(owner.locator("div").filter({ hasText: `MOU: Standard MOU ${stamp}` }).getByText("active", { exact: true }).last()).toBeVisible();

  // BD converts the accepted quotation into a client and starts onboarding.
  await bd.getByRole("button", { name: "Convert to client" }).click();
  await bd.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
  const clientUrl = bd.url();
  await bd.getByRole("button", { name: "Generate onboarding checklist" }).click();
  await expect(bd.getByText(/set the client's entity type/i)).toBeVisible();
  await bd.getByLabel("Legal name").fill(`Kavya Jewels Private Limited ${stamp}`);
  await bd.getByLabel("Entity type").selectOption("private_limited");
  await bd.getByLabel("GST registered?").selectOption("no");
  await bd.getByRole("button", { name: "Save client details" }).click();
  await expect(bd.getByText("Client details saved.")).toBeVisible();
  await bd.getByRole("button", { name: "Generate onboarding checklist" }).click();
  await expect(bd.getByText("PAN of the business")).toBeVisible();
  await expect(bd.getByText("GSTIN and GST certificate")).toHaveCount(0);
  await bd.getByLabel("Answer: Billing address").fill("password: secret123");
  await bd.getByLabel("Answer: Billing address").locator("..").getByRole("button", { name: "Submit" }).click();
  await expect(bd.getByText(/Never share passwords/)).toBeVisible();
  await bd.getByLabel("Answer: Billing address").fill("Shop 4, Jayanagar, Bengaluru");
  await bd.getByLabel("Answer: Billing address").locator("..").getByRole("button", { name: "Submit" }).click();
  await expect(bd.getByText("Shop 4, Jayanagar, Bengaluru").first()).toBeVisible();

  // Agreement from the template: the missing signatory blocks approval until added.
  await bd.getByRole("button", { name: "Generate draft" }).click();
  await bd.waitForURL(/\/agreements\/[0-9a-f-]{36}$/);
  const agreementUrl = bd.url();
  await expect(bd.getByText(/Fill these before approval: \{\{signatory.name\}\}/)).toBeVisible();
  await expect(bd.getByLabel("Agreement text")).toHaveValue(/Kavya Jewels Private Limited/);
  await owner.goto(agreementUrl);
  await owner.getByRole("button", { name: "Approve agreement" }).click();
  await expect(owner.getByText(/Fill these before approval: signatory.name/)).toBeVisible();
  const text = await bd.getByLabel("Agreement text").inputValue();
  await bd.getByLabel("Agreement text").fill(text.replace("{{signatory.name}}", "Kavya Rao, Director"));
  await bd.getByRole("button", { name: "Save text" }).click();
  await expect(bd.getByText("Saved.")).toBeVisible();
  await owner.reload();
  await owner.getByRole("button", { name: "Approve agreement" }).click();
  await expect(owner.getByRole("heading", { name: /BBM-A-\d{4}-\d{4}/ })).toBeVisible();
  const apdf = await owner.request.get(agreementUrl.replace("/agreements/", "/api/agreements/") + "/pdf");
  expect(apdf.headers()["content-type"]).toBe("application/pdf");

  // Manual signature: BD requests, owner records the signed copy.
  await bd.reload();
  await bd.getByLabel("Signer name").fill("Kavya Rao");
  await bd.getByRole("button", { name: "Request signature" }).click();
  await expect(bd.getByText("An admin records the signed copy.")).toBeVisible();
  await owner.reload();
  await owner.getByLabel("Signature evidence").fill("Signed PDF received by email from Kavya Rao");
  owner.once("dialog", (d) => d.accept());
  await owner.getByRole("button", { name: "Record as signed" }).click();
  await expect(owner.getByText("signed", { exact: true }).first()).toBeVisible();
  await owner.screenshot({ path: "test-results/agreement-signed.png", fullPage: true });

  // Retainer engagement from the signed MOU: commitments, review, payment condition, generated periods.
  await owner.goto(clientUrl);
  await owner.getByText("New engagement").click();
  await owner.getByLabel("Engagement title").fill(`Kavya social retainer ${stamp}`);
  await owner.getByLabel("Start date").fill("2027-01-01");
  await owner.getByLabel("Contract end date").fill("2027-03-31");
  await owner.getByLabel("Payment condition before start").fill("Advance for month one before start");
  await owner.getByRole("button", { name: "Create engagement draft" }).click();
  await expect(owner.getByText(/unused-deliverable policy written in the agreement/)).toBeVisible();
  await owner.getByLabel("Unused deliverables policy").selectOption("expire");
  await owner.getByRole("button", { name: "Create engagement draft" }).click();
  await owner.waitForURL(/\/engagements\/[0-9a-f-]{36}$/);
  const engagementUrl = owner.url();
  await owner.getByLabel("Deliverable", { exact: true }).fill("Social post");
  await owner.getByLabel("Quantity per period").fill("3");
  await owner.getByRole("button", { name: "Add commitment" }).click();
  await expect(owner.getByText("3 × Social post")).toBeVisible();
  await owner.getByRole("button", { name: "Send to commercial review" }).click();
  await owner.getByRole("button", { name: "Mark engagement signed" }).click();
  await expect(owner.getByLabel("How the condition was met")).toBeVisible();
  await owner.getByLabel("How the condition was met").fill("UTR 4471 advance received 28 Dec");
  await owner.getByRole("button", { name: "Confirm payment condition" }).click();
  await owner.getByRole("button", { name: "Activate and create periods" }).click();
  await expect(owner.getByTestId("period-3")).toBeVisible();
  const p1 = owner.getByTestId("period-1");
  await expect(p1.getByTestId("deliverable")).toHaveCount(3);

  // Deliverable workflow; the client's decision is recorded with how it was given.
  const post = p1.getByTestId("deliverable").filter({ hasText: "Social post 1/3" });
  for (const step of ["Start production", "Send to internal QA", "QA passed", "Send to client for review"]) {
    await post.getByRole("button", { name: step }).click();
    await expect(post.getByRole("button", { name: step })).toHaveCount(0);
  }
  await post.getByLabel("Client decision").fill("Approved by Kavya on WhatsApp call, 6 Jan");
  await post.getByRole("button", { name: "Client approved" }).click();
  await expect(post.getByText("approved", { exact: true })).toBeVisible();
  await post.getByRole("button", { name: "Mark delivered" }).click();
  await expect(p1.getByText("1/3 delivered")).toBeVisible();

  // BD can read but not amend; the owner pauses through an authorised amendment.
  await bd.goto(engagementUrl);
  await expect(bd.getByText("Period 1:", { exact: false })).toBeVisible();
  await expect(bd.getByRole("button", { name: "Record authorised amendment" })).toHaveCount(0);
  await owner.getByLabel("Effective date").fill("2027-02-01");
  await owner.getByLabel("Reason", { exact: true }).fill("Client asked to pause during store renovation");
  await owner.getByRole("button", { name: "Record authorised amendment" }).click();
  await expect(owner.getByText("Amendment history")).toBeVisible();
  await expect(owner.getByText("paused", { exact: true }).first()).toBeVisible();
  await expect(owner.getByRole("button", { name: "Start production" })).toHaveCount(0);
  await owner.screenshot({ path: "test-results/engagement.png", fullPage: true });

  await owner.context().close();
  await bd.context().close();
});
