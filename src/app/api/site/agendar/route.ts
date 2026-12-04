import { createAppointment } from "@/lib/booking";
import { q } from "@/lib/db";
import { hasValidKey, unauthorized } from "@/lib/integration";

// POST /api/site/agendar → cria o agendamento feito pelo cliente no site.
// O site repassa o IP do cliente em x-client-ip para o limite de tentativas.
const MAX_PER_HOUR = 15;

export async function POST(req: Request) {
  if (!hasValidKey(req)) return unauthorized();
  const ip = req.headers.get("x-client-ip")?.slice(0, 64) || null;

  const [hits] = await q<{ n: number }>(
    "select count(*)::int n from login_attempts where login = 'agendamento' and ip is not distinct from $1 and at > now() - interval '1 hour'",
    [ip],
  );
  if (hits.n >= MAX_PER_HOUR) {
    return Response.json({ ok: false, error: "Muitas tentativas seguidas. Tente de novo mais tarde ou fale com a barbearia." }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  }

  try {
    const result = await createAppointment(
      {
        serviceIds: Array.isArray(body.serviceIds) ? body.serviceIds.map(Number) : [],
        barberId: Number(body.barberId) || 0,
        day: String(body.day ?? ""),
        min: Number(body.min),
        name: String(body.name ?? ""),
        phone: String(body.phone ?? ""),
        optin: body.optin === true,
      },
      "site",
    );
    await q("insert into login_attempts (login, ip, ok) values ('agendamento', $1, $2)", [ip, result.ok]);
    return Response.json(result);
  } catch (err) {
    console.error("agendamento falhou", err);
    return Response.json({ ok: false, error: "Não conseguimos agendar agora. Tente de novo em instantes." }, { status: 500 });
  }
}
