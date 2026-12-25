import { NextResponse } from "next/server";
import { getCtx } from "@/server/auth/session";
import { getOrgProfile, quotationPdfData } from "@/server/sales/sales";
import { renderQuotationPdf } from "@/server/pdf/documents";
import { AppError } from "@/lib/result";

export const dynamic = "force-dynamic";

// Generated on request from the stored (and, once accepted, frozen) data. Nothing is cached publicly.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx || ctx.user.userType !== "staff" || ctx.user.status !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const [org, data] = await Promise.all([getOrgProfile(ctx), quotationPdfData(ctx, id)]);
    const bytes = await renderQuotationPdf(org, data);
    const name = (data.number ?? `draft-v${data.version}`).replace(/[^A-Za-z0-9-]/g, "_");
    return new NextResponse(Buffer.from(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code }, { status: e.code === "not_found" ? 404 : 403 });
    throw e;
  }
}
