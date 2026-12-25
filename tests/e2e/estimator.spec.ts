import { resetSignInLimiter } from "./global-setup";
import { expect, test, type Browser } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD ?? "Local-Test-Passw0rd!";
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

test.beforeAll(resetSignInLimiter);

test("estimator: size services in front of a client, add extras, see hours, fees and 18% GST, save and print", async ({ browser }) => {
  test.setTimeout(120_000);
  const bd = await session(browser, "bd@bbm.test");
  await bd.goto("/estimates");
  await bd.getByLabel("Prepared for").fill(`Sri Test Infra ${stamp}`);
  await bd.getByTestId("create-estimate").click();
  await bd.waitForURL(/\/estimates\/[0-9a-f-]{36}$/);
  await expect(bd.getByText("These are draft starting rates")).toBeVisible();

  // Website: setup ₹12,000 + 5 pages × ₹3,500 + 1 form × ₹1,000 = ₹30,500 one-time.
  await bd.getByTestId("add-service-select").selectOption({ label: "Website design and development" });
  await bd.getByTestId("add-service").click();
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹35,990.00"); // 30,500 + 18%
  // Client wants 8 pages instead of 5.
  await bd.getByLabel("Quantity: Pages").fill("8");
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹48,380.00"); // 41,000 + 18%

  // Add-on from the list: website maintenance (monthly ₹3,000).
  const block = bd.getByTestId("estimate-block").first();
  await block.getByLabel("Add-on").selectOption({ label: "Website maintenance (4 h, ₹3000/month, monthly)" });
  await block.getByRole("button", { name: "+ Add-on" }).click();
  await expect(bd.getByTestId("monthly-total")).toHaveText("₹3,540.00");

  // Custom add-on priced from hours at the standard rate (2 h × ₹750), then made complimentary.
  await block.getByRole("button", { name: "+ Custom add-on" }).click();
  await block.getByTestId("custom-addon").getByLabel("What is it").fill("Route map design");
  await block.getByTestId("custom-addon").getByLabel("Hours / unit").fill("2");
  await block.getByTestId("custom-addon").getByRole("button", { name: "Add" }).click();
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹50,150.00"); // 42,500 + 18%
  await bd.getByLabel("Complimentary: Route map design").check();
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹48,380.00");

  // Social media: 12 posts, 12 stories, 4 reels, 1 platform + calendar = ₹30,200/month.
  await bd.getByTestId("add-service-select").selectOption({ label: "Social media marketing" });
  await bd.getByTestId("add-service").click();
  await expect(bd.getByTestId("monthly-total")).toHaveText("₹39,176.00"); // (3,000 maintenance + 3,000 + 9,600 + 3,600 + 12,000 + 2,000) × 1.18

  // Negotiated reduction on one-time fees, then save: the server's totals match the screen.
  await bd.getByLabel("Negotiated reduction").fill("1000");
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹47,200.00"); // 40,000 + 18%
  await bd.getByTestId("save-estimate").click();
  await expect(bd.getByText("Estimate saved.")).toBeVisible();
  await bd.reload();
  await expect(bd.getByTestId("one-time-total")).toHaveText("₹47,200.00");
  await expect(bd.getByTestId("monthly-total")).toHaveText("₹39,176.00");
  await expect(bd.getByLabel("Quantity: Pages")).toHaveValue("8");

  // Client PDF on the letterhead, with and without hours.
  const url = bd.url();
  const pdf = await bd.request.get(url.replace("/estimates/", "/api/estimates/") + "/pdf");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await bd.request.get(url.replace("/estimates/", "/api/estimates/") + "/pdf?hours=0")).status()).toBe(200);

  await bd.goto("/estimates");
  await expect(bd.getByTestId("estimate-row").filter({ hasText: `Sri Test Infra ${stamp}` })).toContainText("INR 47,200.00");

  // Employees cannot open estimates or the rate card; BD can read the rate card but not edit it.
  const emp = await session(browser, "employee@bbm.test");
  await emp.goto("/estimates");
  await expect(emp).toHaveURL(/denied=sales\.read/);
  await bd.goto("/settings/estimator");
  await expect(bd.getByTestId("rate-service").first()).toBeVisible();
  await expect(bd.getByRole("button", { name: "Save service" })).toHaveCount(0);
});
