import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, fromDbError } from "@/lib/result";

export type AppRole =
  | "super_admin" | "admin" | "business_development" | "project_manager"
  | "employee" | "finance" | "client";

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  userType: "staff" | "client";
  clientId: string | null;
  status: string;
  roles: AppRole[];
  permissions: Set<string>;
}

/** Everything a service function needs. Built per request from cookies, or in tests from a JWT. */
export interface Ctx {
  supabase: SupabaseClient;
  user: SessionUser;
  requestId: string;
}

export function can(ctx: Pick<Ctx, "user">, permission: string) {
  return ctx.user.status === "active" && ctx.user.permissions.has(permission);
}

/** Server-side permission check. RLS enforces the same rule in the database. */
export function require(ctx: Pick<Ctx, "user">, ...permissions: string[]) {
  if (ctx.user.status !== "active") throw new AppError("forbidden", "Your account is not active.");
  for (const p of permissions) {
    if (!ctx.user.permissions.has(p)) throw new AppError("forbidden", "You do not have permission to do this.");
  }
}

export function requireStaff(ctx: Pick<Ctx, "user">) {
  if (ctx.user.userType !== "staff" || ctx.user.status !== "active") {
    throw new AppError("forbidden", "Staff access only.");
  }
}

/** Unwrap a Supabase response, converting database errors to AppError. */
export function unwrap<T>(res: { data: T | null; error: { code?: string; message: string } | null }): T {
  if (res.error) throw fromDbError(res.error);
  return res.data as T;
}

export async function loadSessionUser(supabase: SupabaseClient, userId: string): Promise<SessionUser | null> {
  const [profileRes, rolesRes, permsRes] = await Promise.all([
    supabase.from("profiles").select("id,email,full_name,user_type,client_id,status").eq("id", userId).maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.rpc("my_permissions"),
  ]);
  if (profileRes.error || !profileRes.data) return null;
  const p = profileRes.data;
  return {
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    userType: p.user_type,
    clientId: p.client_id,
    status: p.status,
    roles: (rolesRes.data ?? []).map((r: { role: AppRole }) => r.role),
    permissions: new Set(((permsRes.data ?? []) as string[])),
  };
}
