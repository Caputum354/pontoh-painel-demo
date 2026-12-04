import { getMp, noteWebhook, syncPayment, validSignature } from "@/lib/mercadopago";

// POST /api/mercadopago/webhook → aviso do Mercado Pago de que um pagamento mudou.
// O aviso só serve de "campainha": a situação real é sempre consultada na API do Mercado Pago.
export async function POST(req: Request) {
  const url = new URL(req.url);
  const body = (await req.json().catch(() => null)) as { type?: string; topic?: string; action?: string; data?: { id?: string | number } } | null;
  const type = body?.type ?? body?.topic ?? url.searchParams.get("type") ?? url.searchParams.get("topic");
  const dataId = url.searchParams.get("data.id") ?? (body?.data?.id !== undefined ? String(body.data.id) : null) ?? url.searchParams.get("id");

  if (type !== "payment" || !dataId || !/^\d{1,20}$/.test(dataId)) return Response.json({ ok: true, ignored: true });

  const mp = await getMp();
  if (!mp.token) return Response.json({ ok: true, ignored: true });

  if (mp.secret && !validSignature(mp.secret, req.headers.get("x-signature"), req.headers.get("x-request-id"), url.searchParams.get("data.id") ?? dataId)) {
    console.error("aviso do Mercado Pago com assinatura inválida", dataId);
    await noteWebhook(false, "Assinatura inválida: confira a assinatura secreta em Ajustes");
    return Response.json({ error: "assinatura inválida" }, { status: 401 });
  }

  try {
    const status = await syncPayment(Number(dataId), mp);
    await noteWebhook(true, status ? `Pagamento ${dataId}: ${status}` : `Pagamento ${dataId} não é deste painel`);
    return Response.json({ ok: true });
  } catch (err) {
    console.error("aviso do Mercado Pago falhou", err);
    await noteWebhook(false, "Não consegui consultar o pagamento no Mercado Pago");
    // 500 faz o Mercado Pago tentar de novo mais tarde.
    return Response.json({ error: "tente de novo" }, { status: 500 });
  }
}
