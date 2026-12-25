import { z } from "zod";
import { AppError } from "@/lib/result";
import { require, unwrap, type AppRole, type Ctx } from "@/server/context";
import type { SupabaseClient } from "@supabase/supabase-js";

export const ROLES: AppRole[] = ["super_admin", "admin", "business_development", "project_manager", "employee", "finance", "client"];

export const inviteSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  full_name: z.string().trim().min(1).max(200),
  role: z.enum(ROLES as [AppRole, ...AppRole[]]),
  client_id: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
}).refine((v) => (v.role === "client") === Boolean(v.client_id), { message: "Client users must be linked to a client; staff must not.", path: ["client_id"] });

/**
 * Invite a user. The invitation row (RLS: users.manage) decides their role when
 * they accept; the Auth admin API sends the email. `admin` is the service-role
 * client, used only after the permission check above.
 */
export async function inviteUser(ctx: Ctx, admin: SupabaseClient | null, raw: z.input<typeof inviteSchema>, redirectTo: string) {
  require(ctx, "users.manage");
  const input = inviteSchema.parse(raw);
  if (input.role === "super_admin" && !ctx.user.roles.includes("super_admin")) {
    throw new AppError("forbidden", "Only a super admin can invite a super admin.");
  }
  const inv = unwrap(
    await ctx.supabase.from("invitations").insert({ email: input.email, role: input.role, client_id: input.client_id ?? null, invited_by: ctx.user.id }).select("id").single(),
  ) as { id: string };
  if (!admin) {
    return { invitationId: inv.id, emailSent: false, note: "Invitation recorded. Email not sent: SUPABASE_SERVICE_ROLE_KEY is not configured." };
  }
  const { error } = await admin.auth.admin.inviteUserByEmail(input.email, { data: { full_name: input.full_name }, redirectTo });
  if (error) {
    await ctx.supabase.from("invitations").update({ revoked_at: new Date().toISOString() }).eq("id", inv.id);
    throw new AppError("unavailable", `The invitation email could not be sent: ${error.message}`);
  }
  return { invitationId: inv.id, emailSent: true };
}

export async function revokeInvitation(ctx: Ctx, id: string) {
  require(ctx, "users.manage");
  unwrap(await ctx.supabase.from("invitations").update({ revoked_at: new Date().toISOString() }).eq("id", id).is("accepted_at", null).select("id"));
}

/** Suspend / reactivate / deactivate. RLS blocks a non-active user at once; the ban stops new tokens. */
export async function setUserStatus(ctx: Ctx, admin: SupabaseClient | null, userId: string, status: "active" | "suspended" | "deactivated") {
  require(ctx, "users.manage");
  if (userId === ctx.user.id && status !== "active") throw new AppError("rule_violation", "You cannot suspend your own account.");
  unwrap(await ctx.supabase.from("profiles").update({ status }).eq("id", userId).select("id"));
  if (status !== "active") await revokeSessions(ctx, admin, userId);
  if (admin) {
    await admin.auth.admin.updateUserById(userId, { ban_duration: status === "active" ? "none" : "876000h" });
  }
}

export async function revokeSessions(ctx: Ctx, admin: SupabaseClient | null, userId: string) {
  require(ctx, "users.manage");
  const res = await ctx.supabase.rpc("revoke_user_sessions", { p_user_id: userId });
  if (res.error && admin) {
    // Fallback: a short ban invalidates refresh; lifted immediately for active users.
    await admin.auth.admin.updateUserById(userId, { ban_duration: "1h" });
  } else if (res.error) {
    throw new AppError("unavailable", "Sessions could not be revoked.");
  }
}

export async function grantRole(ctx: Ctx, userId: string, role: AppRole) {
  require(ctx, "roles.manage");
  unwrap(await ctx.supabase.from("user_roles").insert({ user_id: userId, role, granted_by: ctx.user.id }).select("user_id"));
}
export async function removeRole(ctx: Ctx, userId: string, role: AppRole) {
  require(ctx, "roles.manage");
  unwrap(await ctx.supabase.from("user_roles").delete().eq("user_id", userId).eq("role", role).select("user_id"));
}

export async function listUsers(ctx: Ctx) {
  require(ctx, "users.read");
  const [profiles, roles, invites] = await Promise.all([
    ctx.supabase.from("profiles").select("id,email,full_name,user_type,client_id,status,created_at").order("full_name"),
    ctx.supabase.from("user_roles").select("user_id,role"),
    !ctx.user.permissions.has("users.manage") ? Promise.resolve({ data: [], error: null }) :
      ctx.supabase.from("invitations").select("id,email,role,created_at,expires_at,accepted_at,revoked_at").is("accepted_at", null).is("revoked_at", null).order("created_at", { ascending: false }),
  ]);
  const roleMap = new Map<string, AppRole[]>();
  for (const r of (unwrap(roles) as { user_id: string; role: AppRole }[])) roleMap.set(r.user_id, [...(roleMap.get(r.user_id) ?? []), r.role]);
  return {
    users: (unwrap(profiles) as { id: string; email: string; full_name: string; user_type: string; client_id: string | null; status: string; created_at: string }[])
      .map((p) => ({ ...p, roles: roleMap.get(p.id) ?? [] })),
    invitations: (invites.data ?? []) as { id: string; email: string; role: AppRole; created_at: string; expires_at: string }[],
  };
}
