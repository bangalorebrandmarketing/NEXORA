// Navigation (spec §16). Only modules that are built appear; each is gated by
// the permission its pages require.
export interface NavItem { href: string; label: string; permission?: string; mobile?: boolean; short?: string }
export interface NavGroup { label: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  { label: "Overview", items: [{ href: "/", label: "Dashboard", mobile: true, short: "Home" }] },
  {
    label: "Leads / Calls",
    items: [
      { href: "/leads", label: "Lead inbox", permission: "leads.read_assigned", mobile: true, short: "Leads" },
      { href: "/followups", label: "Follow-up calendar", permission: "calls.write", mobile: true, short: "Follow-ups" },
      { href: "/leads/import", label: "Import leads", permission: "leads.import" },
      { href: "/leads/duplicates", label: "Duplicate review", permission: "leads.merge" },
    ],
  },
  {
    label: "Sales",
    items: [
      { href: "/sales", label: "Opportunities", permission: "sales.read", mobile: true, short: "Sales" },
      { href: "/estimates", label: "Estimates", permission: "sales.read" },
    ],
  },
  {
    label: "Clients",
    items: [
      { href: "/clients", label: "Clients & onboarding", permission: "clients.read_assigned", mobile: true, short: "Clients" },
      { href: "/engagements", label: "Engagements", permission: "engagements.read", mobile: true, short: "Projects" },
    ],
  },
  {
    label: "Delivery",
    items: [
      { href: "/work", label: "My work", permission: "tasks.read_assigned", mobile: true, short: "My work" },
      { href: "/timesheets", label: "Timesheets", permission: "timesheets.write_own", mobile: true, short: "Time" },
      { href: "/people", label: "People", permission: "people.read" },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/finance", label: "Invoices & payments", permission: "finance.read", mobile: true, short: "Finance" },
      { href: "/finance/tools", label: "Tools & subscriptions", permission: "tools.manage" },
      { href: "/finance/payouts", label: "Contractor payouts", permission: "people.costs" },
    ],
  },
  {
    label: "Messages",
    items: [
      { href: "/communications", label: "Emails & approvals", permission: "comms.draft", mobile: true, short: "Emails" },
      { href: "/inbox", label: "WhatsApp inbox", permission: "messaging.read", mobile: true, short: "WhatsApp" },
      { href: "/notifications", label: "Notifications", mobile: true, short: "Alerts" },
    ],
  },
  {
    label: "Reports & growth",
    items: [
      { href: "/reports", label: "Reports", permission: "reports.read" },
      { href: "/referrals", label: "Referral partners", permission: "referrals.manage" },
    ],
  },
  {
    label: "Settings",
    items: [
      { href: "/settings/users", label: "Users & invitations", permission: "users.read" },
      { href: "/settings/roles", label: "Roles & permissions", permission: "users.read" },
      { href: "/settings/lead-sources", label: "Lead sources", permission: "settings.manage" },
      { href: "/settings/services", label: "Services catalogue", permission: "services.read" },
      { href: "/settings/estimator", label: "Estimator rates", permission: "services.read" },
      { href: "/settings/templates", label: "Agreement templates", permission: "templates.manage" },
      { href: "/settings/organisation", label: "Organisation details", permission: "settings.manage" },
      { href: "/settings/finance", label: "Tax rules", permission: "settings.manage" },
      { href: "/settings/email-templates", label: "Email templates", permission: "comms.approve" },
      { href: "/settings/integrations", label: "Integrations", permission: "integrations.read" },
      { href: "/settings/ai", label: "AI", permission: "settings.manage" },
      { href: "/settings/audit", label: "Audit log", permission: "audit.read" },
    ],
  },
];

export function visibleNav(permissions: Set<string>): NavGroup[] {
  return NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || permissions.has(i.permission)) }))
    .filter((g) => g.items.length > 0);
}
