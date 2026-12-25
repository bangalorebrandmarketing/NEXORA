import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";
import { loadSessionUser, type Ctx } from "@/server/context";

async function requestId() {
  const h = await headers();
  return h.get("x-request-id") ?? randomUUID();
}

/** The signed-in user's context for this request, or null. Cached per request. */
export const getCtx = cache(async (): Promise<Ctx | null> => {
  const env = publicEnv();
  const rid = await requestId();
  const cookieStore = await cookies();
  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          /* server component render: proxy refreshes cookies */
        }
      },
    },
    global: { headers: { "x-request-id": rid } },
  });
  // getUser() validates the token with Supabase Auth (not just the cookie).
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const user = await loadSessionUser(supabase, data.user.id);
  if (!user) return null;
  return { supabase, user, requestId: rid };
});

/** For pages: require an active staff session or redirect. */
export async function requireStaffPage(permission?: string): Promise<Ctx> {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  if (ctx.user.status !== "active") redirect("/login?error=inactive");
  if (ctx.user.userType !== "staff") redirect("/portal");
  if (permission && !ctx.user.permissions.has(permission)) redirect("/?denied=" + encodeURIComponent(permission));
  return ctx;
}
