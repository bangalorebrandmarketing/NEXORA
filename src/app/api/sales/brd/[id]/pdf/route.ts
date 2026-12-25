import { NextResponse } from "next/server";
import { getCtx } from "@/server/auth/session";
import { getBrd, getOrgProfile } from "@/server/sales/sales";
import { renderBrdPdf } from "@/server/pdf/documents";
import { brdContentSchema } from "@/server/sales/schemas";
import { AppError } from "@/lib/result";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx || ctx.user.userType !== "staff" || ctx.user.status !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const [org, b] = await Promise.all([getOrgProfile(ctx), getBrd(ctx, id)]);
    const client = b.opportunity?.lead?.company_name ?? b.opportunity?.lead?.contact_name ?? "Client";
    const bytes = await renderBrdPdf(org, { title: b.opportunity?.title ?? "BRD", client, version: b.version, status: b.status, content: brdContentSchema.parse(b.content), decided_at: b.decided_at, created_at: b.created_at });
    return new NextResponse(Buffer.from(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="BRD-v${b.version}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code }, { status: e.code === "not_found" ? 404 : 403 });
    throw e;
  }
}
