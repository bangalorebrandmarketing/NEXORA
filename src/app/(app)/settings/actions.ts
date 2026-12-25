"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import { grantRole, inviteSchema, inviteUser, removeRole, revokeInvitation, revokeSessions, setUserStatus, ROLES } from "@/server/admin/users";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/server-env";
import { require, unwrap, type AppRole } from "@/server/context";

const admin = () => (serverEnv().SUPABASE_SERVICE_ROLE_KEY ? createSupabaseAdminClient() : null);
const role = z.enum(ROLES as [AppRole, ...AppRole[]]);

export async function inviteAction(input: unknown) {
  return runAction(inviteSchema, input, async (ctx, d) => {
    const r = await inviteUser(ctx, admin(), d, `${serverEnv().APP_BASE_URL}/auth/confirm?next=/set-password`);
    revalidatePath("/settings/users");
    return r;
  });
}
export async function revokeInvitationAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => { await revokeInvitation(ctx, d.id); revalidatePath("/settings/users"); return true; });
}
export async function setStatusAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), status: z.enum(["active", "suspended", "deactivated"]) }), input, async (ctx, d) => {
    await setUserStatus(ctx, admin(), d.id, d.status); revalidatePath("/settings/users"); return true;
  });
}
export async function revokeSessionsAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => { await revokeSessions(ctx, admin(), d.id); return true; });
}
export async function roleAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), role, grant: z.boolean() }), input, async (ctx, d) => {
    if (d.grant) await grantRole(ctx, d.id, d.role); else await removeRole(ctx, d.id, d.role);
    revalidatePath("/settings/users"); return true;
  });
}
export async function permissionAction(input: unknown) {
  return runAction(z.object({ role, permission: z.string().regex(/^[a-z_]+\.[a-z_]+$/), grant: z.boolean() }), input, async (ctx, d) => {
    require(ctx, "roles.manage");
    if (d.grant) unwrap(await ctx.supabase.from("role_permissions").insert({ role: d.role, permission: d.permission }).select("role"));
    else unwrap(await ctx.supabase.from("role_permissions").delete().eq("role", d.role).eq("permission", d.permission).select("role"));
    revalidatePath("/settings/roles"); return true;
  });
}
export async function leadSourceAction(input: unknown) {
  return runAction(z.object({ code: z.string().regex(/^[a-z_]+$/), default_priority: z.coerce.number().int().min(1).max(9), active: z.boolean() }), input, async (ctx, d) => {
    require(ctx, "settings.manage");
    unwrap(await ctx.supabase.from("lead_sources").update({ default_priority: d.default_priority, active: d.active }).eq("code", d.code).select("code"));
    revalidatePath("/settings/lead-sources"); return true;
  });
}
