import { requireStaffPage } from "@/server/auth/session";
import { getOrgProfile } from "@/server/sales/sales";
import { Card, PageHeader } from "@/components/ui";
import { OrgProfileForm } from "@/components/sales/sales-forms";

export const metadata = { title: "Organisation" };

export default async function OrgPage() {
  const ctx = await requireStaffPage("settings.manage");
  const org = await getOrgProfile(ctx);
  return (
    <>
      <PageHeader title="Organisation details" description="Printed on the letterhead of quotations, BRDs and later agreements and invoices. Only confirmed details belong here." />
      <Card className="max-w-3xl"><OrgProfileForm initial={org as unknown as Record<string, string | null>} /></Card>
    </>
  );
}
