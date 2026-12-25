"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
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

export function MobileNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const items = groups.flatMap((g) => g.items).filter((i) => i.mobile);
  return (
    <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-white md:hidden">
      {items.map((i) => (
        <Link key={i.href} href={i.href}
          className={cn("flex-1 py-3 text-center text-xs font-medium", (i.href === "/" ? path === "/" : path.startsWith(i.href)) ? "text-brand-pink" : "text-ink")}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
