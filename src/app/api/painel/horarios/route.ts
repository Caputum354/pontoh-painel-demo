import type { NextRequest } from "next/server";
import { getUser } from "@/lib/auth";
import { parseIds, slotsFor } from "@/lib/slots";

// Sugestão de horários livres na tela "Novo horário" (só para quem está logado no painel).
export async function GET(req: NextRequest) {
  if (!(await getUser())) return Response.json({ error: "não autorizado" }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const slots = await slotsFor(p.get("dia"), parseIds(p.get("servicos")), Number(p.get("barbeiro") ?? "0"));
  return Response.json({ slots }, { headers: { "Cache-Control": "no-store" } });
}
