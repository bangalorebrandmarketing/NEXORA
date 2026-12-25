import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { visibleNav } from "@/components/shell/nav";
import { MobileNav, Sidebar } from "@/components/shell/sidebar";
import { signOut } from "@/server/auth/actions";
import { redirect } from "next/navigation";
import { envProblems } from "@/lib/server-env";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // A mistyped hosting setting would otherwise surface as an unexplained server error on every page.
  if (envProblems().length) redirect("/setup-required");
  const ctx = await requireStaffPage();
  const groups = visibleNav(ctx.user.permissions);
  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-64 shrink-0 flex-col bg-ink px-3 py-5 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2 px-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/bbm-mark.png" alt="" className="h-8 w-8 rounded" />
          <span className="font-display text-xl font-extrabold tracking-wide text-white">NEXORA</span>
        </Link>
        <div className="flex-1 overflow-y-auto"><Sidebar groups={groups} /></div>
        <div className="mt-4 border-t border-white/10 px-3 pt-4 text-xs text-white/70">
          <p className="truncate font-medium text-white">{ctx.user.fullName || ctx.user.email}</p>
          <p className="truncate">{ctx.user.roles.map((r) => r.replace(/_/g, " ")).join(", ")}</p>
          <form action={signOut}><button className="mt-2 underline hover:text-white">Sign out</button></form>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line bg-white px-4 py-3 md:hidden">
          <span className="font-display text-lg font-extrabold">NEXORA</span>
          <form action={signOut}><button className="text-sm underline">Sign out</button></form>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 md:px-8 md:pb-10">{children}</main>
      </div>
      <MobileNav groups={groups} />
    </div>
  );
}
