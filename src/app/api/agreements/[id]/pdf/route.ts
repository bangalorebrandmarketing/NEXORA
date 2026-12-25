import { NextResponse } from "next/server";
import { getCtx } from "@/server/auth/session";
import { getAgreement } from "@/server/clients/clients";
import { getOrgProfile } from "@/server/sales/sales";
import { renderAgreementPdf } from "@/server/pdf/documents";
import { AppError } from "@/lib/result";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx || ctx.user.userType !== "staff" || ctx.user.status !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const [org, { a }] = await Promise.all([getOrgProfile(ctx), getAgreement(ctx, id)]);
    const bytes = await renderAgreementPdf(org, { title: a.title, number: a.number, status: a.status, body: a.body, client: a.client.legal_name ?? a.client.display_name, sha256: a.content_sha256 });
    return new NextResponse(Buffer.from(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${(a.number ?? "agreement-draft").replace(/[^A-Za-z0-9-]/g, "_")}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code }, { status: e.code === "not_found" ? 404 : 403 });
    throw e;
  }
}
