import { expect, test, type Page } from "@playwright/test";
import { createHmac, randomUUID } from "node:crypto";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
const APP_SECRET = process.env.E2E_META_APP_SECRET ?? "local-e2e-meta-app-secret";
const sign = (body: string) => "sha256=" + createHmac("sha256", APP_SECRET).update(body).digest("hex");

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("WhatsApp: signed message reaches the inbox; a person classifies it and creates the lead", async ({ page, request }) => {
  const tag = randomUUID().slice(0, 6);
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "102290129340398", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "918123031118", phone_number_id: "106540352242922" },
      contacts: [{ profile: { name: `Lakshmi ${tag}` }, wa_id: `9198450${Date.now().toString().slice(-5)}`, user_id: `IN.${tag}` }],
      messages: [{ from: "919845000000", from_user_id: `IN.${tag}`, id: `wamid.${tag}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text",
        text: { body: "Hi! Need help with Instagram reels for my boutique" }, referral: { source_type: "ad", source_id: "1", headline: "Grow your boutique" } }],
    } }] }],
  });
  const unsigned = await request.post("/api/webhooks/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=00" } });
  expect(unsigned.status()).toBe(401);
  const res = await request.post("/api/webhooks/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": sign(body) } });
  expect(res.status()).toBe(200);
  const replay = await request.post("/api/webhooks/whatsapp", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": sign(body) } });
  expect((await replay.json()).duplicates).toBe(1);

  await signIn(page, "bd@bbm.test");
  await page.goto("/inbox?view=unreviewed");
  await page.getByRole("link", { name: new RegExp(`Lakshmi ${tag}`) }).click();
  await expect(page.getByText("Need help with Instagram reels")).toBeVisible();
  await expect(page.getByText("From ad: Grow your boutique")).toBeVisible();
  await page.getByLabel("Classification").selectOption("prospect");
  await expect(page.getByText("Needs review")).toHaveCount(0);
  await page.getByRole("button", { name: "Create lead from this chat" }).click();
  await page.getByLabel("Requirement").fill("Instagram reels for boutique");
  await page.getByRole("button", { name: "Create lead" }).click();
  await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Lakshmi ${tag}`);
  await expect(page.getByText("Source: whatsapp")).toBeVisible();
  await expect(page.getByText("New / unreviewed").first()).toBeVisible();
});

test("Meta: signed lead without an access token shows as failed, awaiting credentials", async ({ page, request }) => {
  const leadgenId = Date.now().toString();
  const body = JSON.stringify({ object: "page", entry: [{ id: "1", time: 1, changes: [{ field: "leadgen", value: { leadgen_id: leadgenId, page_id: "1", form_id: "2", created_time: 1766640000 } }] }] });
  const res = await request.post("/api/webhooks/meta", { data: body, headers: { "content-type": "application/json", "x-hub-signature-256": sign(body) } });
  expect(res.status()).toBe(500); // non-2xx so Meta retries; the ledger makes retries safe

  await signIn(page, "owner@bbm.test");
  await page.goto("/settings/integrations");
  const meta = page.locator("div.rounded-lg", { has: page.getByRole("heading", { name: "Meta Lead Ads" }) });
  await expect(meta.getByText("Awaiting credentials")).toBeVisible();
  await expect(meta.getByText("META_ACCESS_TOKEN", { exact: true })).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toHaveCount(1); // only the website form
  await expect(page.getByText(/Awaiting credentials: META_ACCESS_TOKEN is not set/).first()).toBeVisible();

  await meta.getByRole("button", { name: "Run test event" }).click();
  await expect(page.getByText("Test event ran. Nothing was saved to the CRM.")).toBeVisible();
});

test("website form: consent required, valid enquiry becomes a website lead", async ({ page, request }) => {
  const sid = randomUUID();
  const bad = await request.post("/api/public/website-lead", { data: { name: "Ravi", phone: "9845033333", consent: false } });
  expect(bad.status()).toBe(422);
  const ok = await request.post("/api/public/website-lead", {
    data: { name: `Web ${sid.slice(0, 6)}`, phone: "9845033333", consent: true, message: "Need branding", utm_source: "instagram", submission_id: sid },
  });
  expect(ok.status()).toBe(200);

  await signIn(page, "owner@bbm.test");
  await page.goto(`/leads?q=${encodeURIComponent(`Web ${sid.slice(0, 6)}`)}`);
  await page.getByRole("link", { name: new RegExp(`Web ${sid.slice(0, 6)}`) }).first().click();
  await expect(page.getByText("Source: website")).toBeVisible();
});

test("BD can use the inbox but cannot open integration settings", async ({ page }) => {
  await signIn(page, "bd@bbm.test");
  await page.goto("/settings/integrations");
  await expect(page).toHaveURL(/denied=integrations.read/);
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "WhatsApp inbox" })).toBeVisible();
});
