import type { NextRequest } from "next/server";
import { hasValidKey, unauthorized } from "@/lib/integration";
import { statusByToken } from "@/lib/mercadopago";

// GET /api/site/pagamento?t=<código do agendamento> → situação do Pix do agendamento (o site pergunta a cada poucos segundos).
export async function GET(req: NextRequest) {
  if (!hasValidKey(req)) return unauthorized();
  try {
    const s = await statusByToken(req.nextUrl.searchParams.get("t") ?? "");
    if (!s) return Response.json({ error: "não encontrado" }, { status: 404 });
    // "paid" (pago), "pending" (aguardando), "expired" (prazo acabou e o horário foi liberado), "refunded" (devolvido)
    const state = s.payStatus === "paid" && s.status !== "cancelado" ? "paid" : s.payStatus === "pending" ? "pending" : s.payStatus === "refunded" ? "refunded" : "expired";
    return Response.json({ state, deadline: s.deadline }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("situação do Pix falhou", err);
    return Response.json({ error: "indisponível" }, { status: 502 });
  }
}
