import Link from "next/link";
import { envProblems } from "@/lib/server-env";

export const metadata = { title: "Setup required" };
export const dynamic = "force-dynamic";

export default function SetupRequired() {
  const problems = envProblems();
  const supabaseMissing = !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      {problems.length > 0 ? (
        <>
          <h1 className="font-display text-2xl font-semibold">Some hosting settings need fixing</h1>
          <p className="mt-3 text-sm text-muted">
            Correct these environment variables on the host, then redeploy. Values are never shown here.
          </p>
          <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">
            {problems.map((p) => (
              <li key={p.key + p.reason}><code>{p.key}</code>: {p.reason}</li>
            ))}
          </ul>
        </>
      ) : supabaseMissing ? (
        <>
          <h1 className="font-display text-2xl font-semibold">NEXORA is not connected to Supabase yet</h1>
          <p className="mt-3 text-sm text-muted">
            Set <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> and (server only)
            <code> SUPABASE_SERVICE_ROLE_KEY</code>, run the migrations in <code>supabase/migrations</code>, then reload.
            See <code>docs/DEPLOYMENT.md</code>.
          </p>
        </>
      ) : (
        <>
          <h1 className="font-display text-2xl font-semibold">Settings look complete</h1>
          <p className="mt-3 text-sm text-muted"><Link className="underline" href="/">Go to NEXORA</Link></p>
        </>
      )}
    </main>
  );
}
