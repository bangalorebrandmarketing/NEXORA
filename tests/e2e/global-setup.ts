import { Client } from "pg";

// The sign-in limiter (8 attempts per email per 5 minutes) is real and stays on.
// Each e2e run signs the same test users in several times, so clear the local
// e2e database's counters before a run. Never point this at a shared database.
export async function resetSignInLimiter() {
  const url = process.env.E2E_DATABASE_URL ?? "postgres://postgres@localhost:54322/nexora_e2e";
  if (!/nexora_e2e/.test(url)) throw new Error("E2E_DATABASE_URL must point at the local nexora_e2e database");
  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query("delete from public.rate_limits");
  await client.end();
}

// Also called by the longest specs before they start: the suite as a whole signs the same
// users in more than 8 times in 5 minutes.
export default resetSignInLimiter;
