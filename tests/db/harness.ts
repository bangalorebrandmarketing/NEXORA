// Test harness for database-level tests (RLS, triggers, RPCs) against a local
// Postgres prepared by scripts/db-reset-local.sh. Each test runs inside a
// transaction that is rolled back, impersonating a user the same way
// PostgREST does: SET ROLE authenticated + request.jwt.claims.
import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export const pool = new Pool({
  host: process.env.PGHOST ?? "/tmp",
  port: Number(process.env.PGPORT ?? 54322),
  user: process.env.PGUSER ?? "postgres",
  database: process.env.NEXORA_TEST_DB ?? "nexora_test",
  max: 4,
});

export type Role =
  | "super_admin" | "admin" | "business_development" | "project_manager"
  | "employee" | "finance" | "client";

export interface Db {
  q<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T>;
  /** Run the callback as `userId` (or anon when null), then return to superuser. */
  as<T>(userId: string | null, fn: () => Promise<T>): Promise<T>;
  /** Expect the statement to fail; returns the error message. */
  fails(sql: string, params?: unknown[]): Promise<string>;
  createUser(role: Role, opts?: { clientId?: string; email?: string; name?: string }): Promise<string>;
  createClient(name?: string, accountManager?: string): Promise<string>;
}

export async function withDb(fn: (db: Db) => Promise<void>) {
  const conn: PoolClient = await pool.connect();
  let sp = 0;
  try {
    await conn.query("begin");
    const db: Db = {
      async q(sql, params) {
        return (await conn.query(sql, params as unknown[])).rows;
      },
      async one(sql, params) {
        const rows = (await conn.query(sql, params as unknown[])).rows;
        if (rows.length !== 1) throw new Error(`expected 1 row, got ${rows.length}`);
        return rows[0];
      },
      async as(userId, fn2) {
        const claims = userId
          ? JSON.stringify({ sub: userId, role: "authenticated" })
          : JSON.stringify({ role: "anon" });
        await conn.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
        await conn.query(userId ? "set local role authenticated" : "set local role anon");
        let failed = false;
        try {
          return await fn2();
        } catch (e) {
          failed = true;
          throw e;
        } finally {
          // After a failed statement the transaction is aborted; resetting would mask the real error.
          if (!failed) {
            await conn.query("reset role");
            await conn.query(`select set_config('request.jwt.claims', '', true)`);
          }
        }
      },
      async fails(sql, params) {
        const name = `sp${++sp}`;
        await conn.query(`savepoint ${name}`);
        try {
          await conn.query(sql, params as unknown[]);
        } catch (e) {
          await conn.query(`rollback to savepoint ${name}`);
          return (e as Error).message;
        }
        await conn.query(`release savepoint ${name}`);
        throw new Error(`expected statement to fail: ${sql}`);
      },
      async createUser(role, opts = {}) {
        const email = opts.email ?? `${role}-${randomUUID().slice(0, 8)}@example.test`;
        await conn.query(
          `insert into public.invitations (email, role, client_id) values ($1, $2, $3)`,
          [email, role, opts.clientId ?? null],
        );
        const { rows } = await conn.query(
          `insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
           values ($1, jsonb_build_object('full_name', $2::text), now()) returning id`,
          [email, opts.name ?? role],
        );
        return rows[0].id as string;
      },
      async createClient(name = "Test Client", accountManager) {
        const { rows } = await conn.query(
          `insert into public.clients (display_name, account_manager_id) values ($1, $2) returning id`,
          [name, accountManager ?? null],
        );
        return rows[0].id as string;
      },
    };
    await fn(db);
  } finally {
    await conn.query("rollback");
    conn.release();
  }
}
