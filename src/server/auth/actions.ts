"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { cookieClient, clientIp } from "./supabase-cookie-client";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface FormState { error?: string; message?: string }

async function allowed(bucket: string, windowSeconds: number, max: number) {
  // Supabase Auth applies its own limits; this adds a per-IP/email limit when
  // the service key is configured. Fails open only if the limiter is absent.
  if (!serverEnv().SUPABASE_SERVICE_ROLE_KEY) return true;
  const { data, error } = await createSupabaseAdminClient().rpc("rate_limit_hit", {
    p_bucket: bucket, p_window_seconds: windowSeconds, p_max: max,
  });
  return error ? true : Boolean(data);
}

const signInSchema = z.object({ email: z.email(), password: z.string().min(1).max(200), next: z.string().optional() });

export async function signIn(_: FormState, form: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and password." };
  const { email, password, next } = parsed.data;
  const ip = await clientIp();
  if (!(await allowed(`signin:ip:${ip}`, 300, 20)) || !(await allowed(`signin:email:${email.toLowerCase()}`, 300, 8))) {
    return { error: "Too many attempts. Wait a few minutes and try again." };
  }
  const supabase = await cookieClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: "Email or password is incorrect, or the email is not verified yet." };
  const { data: profile } = await supabase.from("profiles").select("status,user_type").eq("id", data.user.id).maybeSingle();
  if (!profile || profile.status !== "active") {
    await supabase.auth.signOut();
    return { error: "This account is not active. Ask a NEXORA administrator for an invitation." };
  }
  await supabase.rpc("log_security_event", { p_event: "sign_in", p_detail: {} });
  const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : profile.user_type === "client" ? "/portal" : "/";
  redirect(dest);
}

export async function signOut() {
  const supabase = await cookieClient();
  await supabase.rpc("log_security_event", { p_event: "sign_out", p_detail: {} });
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

export async function requestPasswordReset(_: FormState, form: FormData): Promise<FormState> {
  const email = z.email().safeParse(form.get("email"));
  const generic = { message: "If that email belongs to a NEXORA account, a reset link is on its way." };
  if (!email.success) return { error: "Enter a valid email." };
  const ip = await clientIp();
  if (!(await allowed(`reset:ip:${ip}`, 3600, 10))) return generic;
  const supabase = await cookieClient();
  await supabase.auth.resetPasswordForEmail(email.data, {
    redirectTo: `${serverEnv().APP_BASE_URL}/auth/confirm?next=/set-password`,
  });
  return generic;
}

const passwordSchema = z.object({
  password: z.string().min(12, "Use at least 12 characters.").max(200),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { message: "The two passwords do not match.", path: ["confirm"] });

export async function setPassword(_: FormState, form: FormData): Promise<FormState> {
  const parsed = passwordSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await cookieClient();
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return { error: "Your link has expired. Request a new one." };
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { error: error.message };
  await supabase.rpc("log_security_event", { p_event: "password_changed", p_detail: {} });
  redirect("/");
}
