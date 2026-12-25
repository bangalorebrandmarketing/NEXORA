// First super admin for a new NEXORA project. Refuses to run once any super admin exists.
// Creates a super_admin invitation and sends Supabase's invite email; the person sets their password
// from the link, and the invitation gives them the role on first sign-in.
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APP_BASE_URL
// Usage: node scripts/bootstrap-owner.mjs owner@example.com "Full Name"
import { createClient } from "@supabase/supabase-js";

const [email, fullName] = process.argv.slice(2);
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, APP_BASE_URL: base } = process.env;
if (!email || !fullName || !url || !key || !base) {
  console.error('Usage: node scripts/bootstrap-owner.mjs <email> "<full name>" (needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APP_BASE_URL)');
  process.exit(1);
}
const sb = createClient(url, key, { auth: { persistSession: false } });
const { count, error: e1 } = await sb.from("user_roles").select("user_id", { count: "exact", head: true }).eq("role", "super_admin");
if (e1) { console.error(e1.message); process.exit(1); }
if (count) { console.error("A super admin already exists. Invite people from Settings, Users & invitations instead."); process.exit(1); }
const { error: e2 } = await sb.from("invitations").insert({ email, role: "super_admin" });
if (e2) { console.error(e2.message); process.exit(1); }
const { error: e3 } = await sb.auth.admin.inviteUserByEmail(email, { data: { full_name: fullName }, redirectTo: `${base.replace(/\/$/, "")}/auth/confirm?next=/set-password` });
if (e3) { console.error(`Invitation saved, but the email failed: ${e3.message}`); process.exit(1); }
console.log(`Invitation sent to ${email}. They become super admin when they accept it.`);
