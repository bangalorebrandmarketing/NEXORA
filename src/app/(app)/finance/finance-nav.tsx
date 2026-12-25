import Link from "next/link";

const TABS = [
  { href: "/finance", label: "Invoices", perm: "finance.read" },
  { href: "/finance/payments", label: "Payments", perm: "finance.read" },
  { href: "/finance/expenses", label: "Expenses", perm: "finance.read" },
  { href: "/finance/tools", label: "Tools & subscriptions", perm: "tools.manage" },
  { href: "/finance/payouts", label: "Contractor payouts", perm: "people.costs" },
];

export function FinanceNav({ active, permissions }: { active: string; permissions: Set<string> }) {
  return (
    <nav className="mb-4 flex flex-wrap gap-2 text-sm" aria-label="Finance sections">
      {TABS.filter((t) => permissions.has(t.perm) || (t.perm === "tools.manage" && permissions.has("finance.read"))).map((t) => (
        <Link key={t.href} href={t.href} className={`rounded-md border px-3 py-1.5 ${t.href === active ? "border-ink bg-ink text-white" : "border-line bg-white hover:bg-blush"}`}>{t.label}</Link>
      ))}
    </nav>
  );
}

export const invoiceTone = (s: string) => (s === "paid" ? "good" : s === "void" ? "bad" : s === "draft" ? "neutral" : s === "partially_paid" ? "info" : "warn") as "good" | "bad" | "neutral" | "info" | "warn";
