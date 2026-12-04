import { q } from "@/lib/db";
import { getMp, syncPayment } from "@/lib/mercadopago";
import { idOfTxid, noteSicrediWebhook } from "@/lib/sicredi";

// POST /api/sicredi/webhook/pix (o Sicredi soma "/pix" ao endereço cadastrado) → aviso de Pix recebido.
// O aviso só serve de "campainha": a situação real é sempre consultada na API do Sicredi (syncPayment),
// e só cobranças criadas por este painel e ainda pendentes são consultadas. Por isso não depende de mTLS.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { pix?: { txid?: string; endToEndId?: string }[] } | null;
  const ids = [...new Set((body?.pix ?? []).map((p) => (p?.txid ? idOfTxid(p.txid) : null)).filter((n): n is number => n !== null))].slice(0, 10);
  if (!ids.length) return Response.json({ ok: true, ignored: true });

  const rows = await q<{ id: string }>(
    "select id from mp_payments where id = any($1::bigint[]) and provider = 'sicredi' and status in ('pending', 'in_process')",
    [ids],
  );
  const mp = await getMp();
  let done = 0;
  for (const r of rows) {
    try {
      await syncPayment(Number(r.id), mp);
      done++;
    } catch (err) {
      console.error("aviso do Sicredi: consulta falhou", r.id, err);
    }
  }
  await noteSicrediWebhook(true, `Aviso recebido: ${done} Pix conferido${done === 1 ? "" : "s"}`);
  return Response.json({ ok: true });
}
