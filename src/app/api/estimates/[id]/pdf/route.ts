import { NextResponse } from "next/server";
import { getCtx } from "@/server/auth/session";
import { getOrgProfile } from "@/server/sales/sales";
import { getEstimate } from "@/server/estimator/estimator";
import { renderEstimatePdf } from "@/server/pdf/documents";
import { AppError } from "@/lib/result";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  if (!ctx || ctx.user.userType !== "staff" || ctx.user.status !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const showHours = new URL(req.url).searchParams.get("hours") !== "0";
  try {
    const [org, { e, lines }] = await Promise.all([getOrgProfile(ctx), getEstimate(ctx, id)]);
    const bytes = await renderEstimatePdf(org, { ...e, lines }, { showHours });
    return new NextResponse(Buffer.from(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${e.number}.pdf"`, "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof AppError) return NextResponse.json({ error: err.code }, { status: err.code === "not_found" ? 404 : 403 });
    throw err;
  }
}
