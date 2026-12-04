import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { q } from "@/lib/db";
import { fmtMoney, fmtPhone, TZ } from "@/lib/time";
import { btnOutline, card, input, pageTitle } from "../../ui";
import { setOptin } from "./actions";

type Row = {
  id: number;
  name: string;
  phone: string;
  whatsapp_optin: boolean;
  optin_source: string | null;
  notes: string | null;
  birth_date: string | null;
  visits: number;
  spent: number;
  last_visit: string | null;
  next_visit: string | null;
};

const fmtDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ busca?: string; whats?: string }> }) {
  await requireOwner();
  const sp = await searchParams;
  const search = (sp.busca ?? "").trim().slice(0, 60);
  const digits = search.replace(/\D/g, "");
  const onlyOptin = sp.whats === "1";

  const [rows, [counts]] = await Promise.all([
    q<Row>(
      `select c.id, c.name, c.phone, c.whatsapp_optin, c.optin_source, c.notes, to_char(c.birth_date, 'DD/MM') as birth_date,
              count(a.id) filter (where a.status in ('marcado','concluido') and a.ends_at <= now())::int visits,
              coalesce(sum(a.price_cents) filter (where a.status in ('marcado','concluido') and a.ends_at <= now()), 0)::int spent,
              (max(a.starts_at) filter (where a.status in ('marcado','concluido') and a.ends_at <= now()) at time zone '${TZ}')::date::text last_visit,
              (min(a.starts_at) filter (where a.status = 'marcado' and a.starts_at > now()) at time zone '${TZ}')::date::text next_visit
       from clients c
       left join appointments a on a.client_id = c.id
       where ($1 = '' or c.name ilike '%' || $1 || '%' or c.notes ilike '%' || $1 || '%' or ($2 <> '' and length($2) >= 4 and c.phone like '%' || $2 || '%'))
         and (not $3 or c.whatsapp_optin)
       group by c.id
       order by max(a.starts_at) desc nulls last, c.created_at desc
       limit 300`,
      [search, digits, onlyOptin],
    ),
    q<{ total: number; optin: number }>("select count(*)::int total, count(*) filter (where whatsapp_optin)::int optin from clients"),
  ]);

  return (
    <div className="max-w-5xl">
      <h1 className={pageTitle}>Clientes</h1>
      <p className="mb-6 mt-1 text-sm text-mute">
        {counts.total} clientes · <span className="text-emerald-300">{counts.optin} aceitam mensagens no WhatsApp</span>
      </p>

      <form className="mb-6 flex flex-wrap items-center gap-3" action="/painel/clientes">
        <input name="busca" defaultValue={search} placeholder="Buscar por nome, telefone ou anotação" className={`${input} max-w-xs`} />
        <label className="flex items-center gap-2 text-sm text-cream-2">
          <input type="checkbox" name="whats" value="1" defaultChecked={onlyOptin} className="h-4 w-4 accent-[#d4a84b]" />
          Só quem aceita WhatsApp
        </label>
        <button className={btnOutline}>Filtrar</button>
        {(search || onlyOptin) && (
          <Link href="/painel/clientes" className="text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-gold-hi">
            Limpar
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <p className={`${card} p-6 text-center text-mute`}>
          {search || onlyOptin ? "Nenhum cliente encontrado." : "Os clientes aparecem aqui assim que marcarem pelo site ou pelo painel."}
        </p>
      ) : (
        <>
        {/* Celular: um cartão por cliente */}
        <ul className={`${card} divide-y divide-line md:hidden`}>
          {rows.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 font-semibold">
                  {c.name}
                  {c.birth_date && <span className="ml-2 text-xs font-normal text-gold">🎂 {c.birth_date}</span>}
                </p>
                <OptinButton c={c} />
              </div>
              {c.notes && <p className="line-clamp-2 text-xs text-mute">{c.notes}</p>}
              <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noopener" className="w-fit tabular-nums text-cream-2 hover:text-gold-hi">
                {fmtPhone(c.phone)}
              </a>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <div><dt className="text-[11px] uppercase tracking-[0.12em] text-mute">Visitas</dt><dd className="tabular-nums">{c.visits}</dd></div>
                <div><dt className="text-[11px] uppercase tracking-[0.12em] text-mute">Total gasto</dt><dd className="tabular-nums">{fmtMoney(c.spent)}</dd></div>
                <div><dt className="text-[11px] uppercase tracking-[0.12em] text-mute">Última</dt><dd className="tabular-nums text-cream-2">{fmtDate(c.last_visit)}</dd></div>
                <div><dt className="text-[11px] uppercase tracking-[0.12em] text-mute">Próxima</dt><dd className="tabular-nums text-gold">{fmtDate(c.next_visit)}</dd></div>
              </dl>
            </li>
          ))}
        </ul>
        <div className={`${card} hidden overflow-x-auto md:block`}>
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-[0.14em] text-mute">
              <tr>
                <th className="px-4 py-3">Cliente</th>
                <th className="px-4 py-3">WhatsApp</th>
                <th className="px-4 py-3 text-right">Visitas</th>
                <th className="px-4 py-3 text-right">Total gasto</th>
                <th className="px-4 py-3">Última</th>
                <th className="px-4 py-3">Próxima</th>
                <th className="px-4 py-3">Mensagens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold">
                      {c.name}
                      {c.birth_date && <span className="ml-2 text-xs font-normal text-gold">🎂 {c.birth_date}</span>}
                    </p>
                    {c.notes && <p className="max-w-[320px] truncate text-xs text-mute" title={c.notes}>{c.notes}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <a href={`https://wa.me/${c.phone}`} target="_blank" rel="noopener" className="tabular-nums text-cream-2 hover:text-gold-hi">
                      {fmtPhone(c.phone)}
                    </a>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{c.visits}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(c.spent)}</td>
                  <td className="px-4 py-3 tabular-nums text-cream-2">{fmtDate(c.last_visit)}</td>
                  <td className="px-4 py-3 tabular-nums text-gold">{fmtDate(c.next_visit)}</td>
                  <td className="px-4 py-3">
                    <OptinButton c={c} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}

type OptinRow = { id: number; whatsapp_optin: boolean; optin_source: string | null };

/** Botão de aceite de WhatsApp (mesmo na tabela e nos cartões do celular). */
function OptinButton({ c }: { c: OptinRow }) {
  return (
    <form action={setOptin.bind(null, c.id, !c.whatsapp_optin)}>
      <button
        className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] ${
          c.whatsapp_optin ? "border-emerald-400/50 text-emerald-300 hover:border-red-300 hover:text-red-300" : "border-line-2 text-mute hover:border-gold hover:text-gold-hi"
        }`}
        title={`${c.optin_source ? `${c.optin_source}. ` : ""}${c.whatsapp_optin ? "Clique se o cliente pedir para parar." : "Clique se o cliente pediu para receber."}`}
      >
        {c.whatsapp_optin ? "✓ Aceita" : "Não aceita"}
      </button>
    </form>
  );
}
