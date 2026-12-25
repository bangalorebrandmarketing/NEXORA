import { NextResponse } from "next/server";
import { getCtx } from "@/server/auth/session";
import { getOrgProfile } from "@/server/sales/sales";
import { invoicePdfData } from "@/server/finance/finance";
import { renderInvoicePdf } from "@/server/pdf/documents";
import { AppError } from "@/lib/result";

export const dynamic = "force-dynamic";


// Rendered on request from the issued invoice's frozen billing snapshot and stored lines.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx || ctx.user.status !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  try {
    const data = await invoicePdfData(ctx, id);
    // Clients get the seller block from the frozen snapshot; the live org profile is read for staff only.
    const seller = data.billing_snapshot?.seller;
    const org = ctx.user.userType === "staff" || !seller ? await getOrgProfile(ctx) : {
      brand_name: seller.brand_name ?? seller.legal_name ?? "", legal_name: seller.legal_name ?? "", tagline: seller.tagline ?? null, phone: seller.phone,
      email: seller.email, website: seller.website ?? null, address: seller.address, tax_id_label: seller.tax_id_label, tax_id: seller.tax_id,
    };
    const bytes = await renderInvoicePdf(org, data);
    const name = (data.number ?? "draft-invoice").replace(/[^A-Za-z0-9-]/g, "_");
    return new NextResponse(Buffer.from(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code }, { status: e.code === "not_found" ? 404 : 403 });
    throw e;
  }
}
