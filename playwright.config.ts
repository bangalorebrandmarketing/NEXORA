import { defineConfig } from "@playwright/test";

// End-to-end tests drive the built app in Chrome against a local stack
// (Postgres + Supabase Auth + PostgREST via scripts/local-supabase-gateway.mjs).
// See docs/TESTING.md for how to start it.
export default defineConfig({
  globalSetup: "./tests/e2e/global-setup.ts",
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    launchOptions: { executablePath: process.env.CHROME_PATH || undefined },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
