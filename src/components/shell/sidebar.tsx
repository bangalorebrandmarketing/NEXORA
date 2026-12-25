"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { NavGroup } from "./nav";
import { cn } from "@/components/ui";

export function Sidebar({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  return (
    <nav aria-label="Main" className="space-y-5">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="px-3 text-xs font-semibold uppercase tracking-wider text-white/50">{g.label}</p>
          <ul className="mt-1 space-y-0.5">
            {g.items.map((i) => (
              <li key={i.href}>
                <Link
                  href={i.href}
                  aria-current={active(i.href) ? "page" : undefined}
                  className={cn("block rounded-md px-3 py-2 text-sm text-white/80 hover:bg-white/10 hover:text-white",
                    active(i.href) && "bg-white/15 text-white")}
                >
                  {i.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** Phone navigation: four quick tabs plus a Menu button that opens every section (same list as the desktop sidebar). */
export function MobileNav({ groups, user, signOut }: { groups: NavGroup[]; user: { name: string; roles: string }; signOut: () => Promise<void> }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) { setLastPath(path); setOpen(false); }
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);
  const quick = groups.flatMap((g) => g.items).filter((i) => i.mobile).slice(0, 4);
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));
  const tab = "flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[11px] font-medium leading-tight";
  return (
    <>
      <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {quick.map((i) => (
          <Link key={i.href} href={i.href} aria-current={isActive(i.href) ? "page" : undefined}
            className={cn(tab, isActive(i.href) ? "text-brand-pink" : "text-ink")}>
            <span aria-hidden className={cn("h-1 w-6 rounded-full", isActive(i.href) ? "bg-brand-pink" : "bg-transparent")} />
            <span className="truncate">{i.short ?? i.label}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setOpen(true)} aria-expanded={open} aria-controls="mobile-menu" className={cn(tab, "text-ink")}>
          <span aria-hidden className="h-1 w-6 rounded-full bg-transparent" />
          <span>Menu</span>
        </button>
      </nav>
      {open && (
        <div id="mobile-menu" role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-40 md:hidden">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-ink/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[85%] max-w-xs flex-col bg-ink pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-xl">
            <div className="flex items-center justify-between px-6 py-4">
              <span className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/bbm-mark.png" alt="" className="h-7 w-7 rounded" />
                <span className="font-display text-lg font-extrabold tracking-wide text-white">NEXORA</span>
              </span>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-2 text-sm text-white/80 hover:bg-white/10">Close</button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 pb-4"><Sidebar groups={groups} /></div>
            <div className="border-t border-white/10 px-6 py-4 text-xs text-white/70">
              <p className="truncate font-medium text-white">{user.name}</p>
              <p className="truncate">{user.roles}</p>
              <form action={signOut}><button className="mt-2 underline hover:text-white">Sign out</button></form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
