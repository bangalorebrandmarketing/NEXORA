// Integration tests run the real service functions through supabase-js
// against PostgREST + local Postgres, so every call goes through RLS exactly
// as it would on Supabase. Requires: local Postgres on :54322 and the
// PostgREST binary (POSTGREST_BIN, default ./tools/postgrest or on PATH).
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export const IT_DB = "nexora_it";
export const JWT_SECRET = "local-integration-test-secret-at-least-32-chars";
export const PGRST_PORT = 54399;
let proc: ChildProcess | undefined;

export default async function setup() {
  const root = path.resolve(__dirname, "../..");
  execFileSync(path.join(root, "scripts/db-reset-local.sh"), {
    env: { ...process.env, NEXORA_TEST_DB: IT_DB },
    stdio: "ignore",
  });
  const bin = process.env.POSTGREST_BIN
    ?? [path.join(root, "tools/postgrest"), "/home/user/tools/postgrest"].find((p) => existsSync(p))
    ?? "postgrest";
  proc = spawn(bin, [], {
    env: {
      ...process.env,
      PGRST_DB_URI: `postgres://authenticator:authenticator@localhost:${process.env.PGPORT ?? 54322}/${IT_DB}`,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: JWT_SECRET,
      PGRST_SERVER_PORT: String(PGRST_PORT),
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_LOG_LEVEL: "crit",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PGRST_PORT}/`);
      if (r.status < 500) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  return async () => {
    proc?.kill();
  };
}
