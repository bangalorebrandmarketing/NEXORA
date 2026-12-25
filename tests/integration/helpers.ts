import { createClient } from "@supabase/supabase-js";
import jwt from "jsonwebtoken";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { loadSessionUser, type Ctx } from "@/server/context";
import { IT_DB, JWT_SECRET, PGRST_PORT } from "./global-setup";

export const pg = new Pool({ host: process.env.PGHOST ?? "/tmp", port: Number(process.env.PGPORT ?? 54322), user: "postgres", database: IT_DB, max: 2 });

const BASE = `http://127.0.0.1:${PGRST_PORT}`;
// supabase-js calls {url}/rest/v1/...; PostgREST serves at the root.
const rewritingFetch: typeof fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  return fetch(url.replace(`${BASE}/rest/v1`, BASE), init);
};

export function clientFor(token: string) {
  return createClient(BASE, token, {
    global: { fetch: rewritingFetch, headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function makeUser(role: string, opts: { clientId?: string } = {}) {
  const email = `${role}-${randomUUID().slice(0, 8)}@example.test`;
  await pg.query(`insert into public.invitations (email, role, client_id) values ($1, $2, $3)`, [email, role, opts.clientId ?? null]);
  const { rows } = await pg.query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"full_name":"Test ${role}"}') returning id`, [email]);
  return rows[0].id as string;
}

export async function ctxFor(userId: string): Promise<Ctx> {
  const token = jwt.sign({ sub: userId, role: "authenticated", aud: "authenticated" }, JWT_SECRET, { expiresIn: "1h" });
  const supabase = clientFor(token);
  const user = await loadSessionUser(supabase, userId);
  if (!user) throw new Error("profile not visible");
  return { supabase, user, requestId: randomUUID() };
}

/** Service-role client, as the verified webhook routes use on the server. */
export function serviceClient() {
  const token = jwt.sign({ role: "service_role" }, JWT_SECRET, { expiresIn: "1h" });
  return clientFor(token);
}
