import { requireStaffPage } from "@/server/auth/session";
import { listTemplates } from "@/server/comms/comms";
import { listClients } from "@/server/clients/clients";
import { Card, PageHeader } from "@/components/ui";
import { EmailDraftForm } from "@/components/comms/comms-forms";

export const metadata = { title: "New email" };

export default async function NewEmailPage({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const ctx = await requireStaffPage("comms.draft");
  const { client } = await searchParams;
  const [clients, templates] = await Promise.all([listClients(ctx), listTemplates(ctx)]);
  return (
    <>
      <PageHeader title="New email" description="Saved as a draft. It goes to an approver before anything is sent." />
      <Card className="max-w-3xl">
        <EmailDraftForm clients={clients.map((c) => ({ id: c.id, label: c.display_name }))} templates={templates.filter((t) => t.active)} defaultClient={client} />
      </Card>
    </>
  );
}
