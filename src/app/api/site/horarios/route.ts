import type { NextRequest } from "next/server";
import { hasValidKey, unauthorized } from "@/lib/integration";
import { parseIds, slotsFor } from "@/lib/slots";

// GET /api/site/horarios?servicos=1,2&barbeiro=3&dia=2026-12-05  (barbeiro=0 → sem preferência)
export async function GET(req: NextRequest) {
  if (!hasValidKey(req)) return unauthorized();
  const p = req.nextUrl.searchParams;
  const slots = await slotsFor(p.get("dia"), parseIds(p.get("servicos")), Number(p.get("barbeiro") ?? "0"));
  return Response.json({ slots }, { headers: { "Cache-Control": "no-store" } });
}
