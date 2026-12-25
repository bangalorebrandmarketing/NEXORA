export const metadata = { title: "Setup required" };
export default function SetupRequired() {
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="font-display text-2xl font-semibold">NEXORA is not connected to Supabase yet</h1>
      <p className="mt-3 text-sm text-muted">
        Set <code>NEXT_PUBLIC_SUPABASE_URL</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> and (server only)
        <code> SUPABASE_SERVICE_ROLE_KEY</code>, run the migrations in <code>supabase/migrations</code>, then reload.
        See <code>docs/SETUP.md</code>.
      </p>
    </main>
  );
}
