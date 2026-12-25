import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { visibleNav } from "@/components/shell/nav";
import { MobileNav, Sidebar } from "@/components/shell/sidebar";
import { signOut } from "@/server/auth/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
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
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-white/10 bg-ink px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] md:hidden">
          <Link href="/" className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/bbm-mark.png" alt="" className="h-7 w-7 rounded" />
            <span className="font-display text-lg font-extrabold tracking-wide text-white">NEXORA</span>
          </Link>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-5 md:px-8 md:pb-10 md:pt-6">{children}</main>
      </div>
      <MobileNav groups={groups} signOut={signOut} user={{ name: ctx.user.fullName || ctx.user.email, roles: ctx.user.roles.map((r) => r.replace(/_/g, " ")).join(", ") }} />
    </div>
  );
}
