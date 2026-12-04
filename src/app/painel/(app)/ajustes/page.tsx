import { requireOwner, ROLE_LABEL, type Role } from "@/lib/auth";
import { listBarbers, listServices } from "@/lib/data";
import { q } from "@/lib/db";
import { card, input, label, pageTitle } from "../../ui";
import { headers } from "next/headers";
import { createUser, registerSicrediWebhook, removeUser, resetPassword, saveBarber, saveMercadoPago, saveMercadoPagoPolicy, savePix, savePixProvider, saveService, saveSicrediCreds } from "./actions";
import { sicrediStatus } from "@/lib/sicredi";
import { getMp, lastWebhook } from "@/lib/mercadopago";
import RowForm from "./RowForm";
import ShopHoursForm from "./ShopHoursForm";
import { getShopWeek } from "@/lib/shop";
import { getPixConfig } from "@/lib/caixa";

const sm = "h-10 rounded-lg border border-line-2 bg-ink px-3 text-sm text-cream focus:border-gold focus:outline-none";
const check = "flex items-center gap-2 text-sm text-cream-2";
const h2 = "font-display text-xl font-semibold uppercase tracking-[0.03em]";

export default async function AjustesPage() {
  const me = await requireOwner();
  const [mp, webhook, h, sc] = await Promise.all([getMp(), lastWebhook(), headers(), sicrediStatus()]);
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";
  const webhookUrl = `${proto}://${host}/api/mercadopago/webhook`;
  const mpTest = mp.token?.startsWith("TEST-");
  const [pix, commissions, shopWeek, ranges, services, barbers, users] = await Promise.all([
    getPixConfig(),
    q<{ id: number; pct: string }>("select id, commission_pct::text as pct from barbers"),
    getShopWeek(),
    q<{ weekday: number; start: number; end: number }>(
      `select w.weekday, min(w.start_min)::int as start, max(w.end_min)::int as "end"
       from weekly_hours w join barbers b on b.id = w.barber_id where b.active and w.works group by w.weekday`,
    ),
    listServices(),
    listBarbers(),
    q<{ id: number; login: string; name: string; role: Role; barber_id: number | null; email: string | null }>(
      "select id, login, name, role, barber_id, email from users order by array_position(array['dev','owner','barber'], role), name",
    ),
  ]);

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div>
        <h1 className={pageTitle}>Ajustes</h1>
        <p className="mt-1 text-sm text-mute">Mudanças em serviços e barbeiros aparecem no site em instantes.</p>
      </div>

      {/* Horário de funcionamento */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Horário de funcionamento</h2>
        <p className="mb-5 mt-1 text-sm text-mute">
          É o horário que o site mostra em “Horários de atendimento”. Os horários livres para agendar vêm de cada barbeiro (Agenda ou Disponibilidade). Se um
          barbeiro atender antes da abertura ou depois do fechamento, a barbearia se ajusta sozinha. Para fechar à meia-noite, use 00:00.
        </p>
        <ShopHoursForm week={shopWeek} barberRange={Object.fromEntries(ranges.map((r) => [r.weekday, { start: r.start, end: r.end }]))} />
      </section>

      {/* Pix */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Pix da barbearia</h2>
        <p className="mb-5 mt-1 text-sm text-mute">
          Usado para gerar o QR Code com o valor certo na hora de receber (Agenda → toque no horário → Receber). O dinheiro cai direto na conta dessa chave.
          {pix && (
            <span className="mt-1 block text-cream-2">
              Chave atual: <strong>{pix.key}</strong> · {pix.name} · {pix.city}
            </span>
          )}
        </p>
        <RowForm action={savePix} submit="Salvar chave Pix" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[160px_1.4fr_1.2fr_1fr_auto] lg:items-end">
          <div>
            <label className={label} htmlFor="pix-type">Tipo da chave</label>
            <select id="pix-type" name="keyType" defaultValue={pix?.keyType ?? "celular"} className={input}>
              <option value="celular">Celular</option>
              <option value="cpf_cnpj">CPF ou CNPJ</option>
              <option value="email">E-mail</option>
              <option value="aleatoria">Chave aleatória</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="pix-key">Chave</label>
            <input id="pix-key" name="key" defaultValue={pix?.key ?? ""} autoComplete="off" className={input} required />
          </div>
          <div>
            <label className={label} htmlFor="pix-name">Nome do recebedor</label>
            <input id="pix-name" name="name" defaultValue={pix?.name ?? "Ponto H Barbearia"} className={input} required />
          </div>
          <div>
            <label className={label} htmlFor="pix-city">Cidade</label>
            <input id="pix-city" name="city" defaultValue={pix?.city ?? ""} className={input} required />
          </div>
        </RowForm>
      </section>

      {/* Pix automático: Mercado Pago ou Sicredi */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Pix automático (Mercado Pago ou Sicredi)</h2>
        <p className="mb-4 mt-1 text-sm text-mute">
          Com o Pix automático ligado, o cliente pode pagar o Pix ao marcar pelo site e o horário fica verde sozinho na Agenda. No balcão, o QR do Pix também
          confirma sozinho. Horário pago online pode ser devolvido pelo painel. Sem credenciais, tudo continua como hoje (pagamento na barbearia).
        </p>

        <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-mute">Por onde cobrar</h3>
        <RowForm action={savePixProvider} submit="Usar este" className="mb-2 flex flex-wrap items-center gap-4">
          {(
            [
              ["mercadopago", "Mercado Pago", Boolean(mp.token)],
              ["sicredi", "Sicredi (dinheiro direto na conta da cooperativa)", sc.verified],
            ] as const
          ).map(([v, l, ok]) => (
            <label key={v} className={check}>
              <input type="radio" name="provider" value={v} defaultChecked={mp.provider === v} className="accent-[#d4a84b]" /> {l}
              <span className={`text-xs ${ok ? "text-emerald-300" : "text-mute"}`}>{ok ? "✓ pronto" : "não configurado"}</span>
            </label>
          ))}
        </RowForm>
        <p className="mb-6 text-sm">
          {mp.ready ? (
            <span className="font-semibold text-emerald-300">✓ Pix automático ligado pelo {mp.label}</span>
          ) : (
            <span className="font-semibold text-cream-2">Pix automático desligado ({mp.label} ainda não configurado)</span>
          )}
        </p>

        <details className="rounded-xl border border-line p-4" open={mp.provider === "mercadopago" || undefined}>
        <summary className="cursor-pointer font-display text-lg font-semibold uppercase tracking-[0.03em] text-cream hover:text-gold-hi">Mercado Pago</summary>
        <p className="mb-5 mt-3 text-sm">
          {mp.token ? (
            <span className="font-semibold text-emerald-300">
              ✓ Conectado{mp.account ? ` · conta ${mp.account}` : ""}
              {mpTest ? <span className="ml-1 text-gold">(credenciais de TESTE)</span> : null}
            </span>
          ) : (
            <span className="font-semibold text-cream-2">Não conectado</span>
          )}
          {mp.token && (
            <span className="block text-xs text-mute">
              Assinatura secreta: {mp.secret ? "cadastrada" : "não cadastrada"} · Chave pública: {mp.publicKey ? "cadastrada" : "não cadastrada"}
            </span>
          )}
        </p>

        <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-mute">Credenciais</h3>
        <RowForm action={saveMercadoPago} submit="Salvar credenciais" className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={label} htmlFor="mp-token">Access Token {mp.token && <span className="font-normal text-mute">(deixe vazio para manter o atual)</span>}</label>
            <input id="mp-token" name="token" type="password" autoComplete="off" spellCheck={false} placeholder="APP_USR-…" className={input} />
          </div>
          <div>
            <label className={label} htmlFor="mp-public">Chave pública (Public Key)</label>
            <input id="mp-public" name="publicKey" autoComplete="off" spellCheck={false} placeholder={mp.publicKey ?? "APP_USR-…"} className={input} />
          </div>
          <div>
            <label className={label} htmlFor="mp-secret">Assinatura secreta do webhook</label>
            <input id="mp-secret" name="secret" type="password" autoComplete="off" spellCheck={false} placeholder={mp.secret ? "•••••• (cadastrada)" : ""} className={input} />
          </div>
        </RowForm>
        {mp.token && (
          <RowForm action={saveMercadoPago} submit="Desligar Mercado Pago" className="mt-3 flex items-center gap-3">
            <input type="hidden" name="remove" value="1" />
          </RowForm>
        )}

        <div className="mt-5 rounded-xl border border-line bg-ink p-3 text-sm">
          <p className="font-semibold text-cream-2">URL do webhook (cadastre no Mercado Pago, evento “Pagamentos”)</p>
          <code className="mt-1 block select-all break-all text-gold">{webhookUrl}</code>
          <p className="mt-1 text-xs text-mute">
            {webhook
              ? `Último aviso recebido: ${new Date(webhook.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · ${webhook.ok ? "✓" : "✗"} ${webhook.detail}`
              : "Nenhum aviso recebido ainda."}
          </p>
        </div>
        </details>

        <details className="mt-4 rounded-xl border border-line p-4" open={mp.provider === "sicredi" || undefined}>
          <summary className="cursor-pointer font-display text-lg font-semibold uppercase tracking-[0.03em] text-cream hover:text-gold-hi">Sicredi (API Pix)</summary>
          <p className="mb-3 mt-3 text-sm text-mute">
            O Pix cai direto na conta PJ da barbearia no Sicredi. Precisa da adesão à API Pix na cooperativa; o passo a passo está no guia do Sicredi do painel.
          </p>
          <p className="mb-4 text-sm">
            {sc.verified ? (
              <span className="font-semibold text-emerald-300">
                ✓ Conexão testada · {sc.env === "producao" ? "produção" : <span className="text-gold">HOMOLOGAÇÃO (teste)</span>}
              </span>
            ) : sc.complete ? (
              <span className="font-semibold text-red-300">Dados enviados, mas o teste de conexão não passou. Confira e envie de novo.</span>
            ) : (
              <span className="font-semibold text-cream-2">Não configurado</span>
            )}
            {(sc.clientId || sc.hasCert) && (
              <span className="block text-xs text-mute">
                Client ID: {sc.clientId ?? "—"} · Secret: {sc.hasSecret ? "enviado" : "falta"} · Chave Pix: {sc.pixKey ?? "falta"} · Certificado:{" "}
                {sc.hasCert ? `vence em ${sc.certExpires ? new Date(sc.certExpires).toLocaleDateString("pt-BR") : "?"}` : "falta"} · Chave privada: {sc.hasKey ? "enviada" : "falta"}
                {sc.refunds === false && <span className="text-gold"> · devoluções não liberadas pelo Sicredi</span>}
              </span>
            )}
            {sc.certExpires && new Date(sc.certExpires).getTime() - Date.now() < 30 * 86400_000 && (
              <span className="block text-xs font-semibold text-gold">O certificado vence em menos de 30 dias: gere um novo no Sicredi e envie aqui.</span>
            )}
          </p>
          <RowForm action={saveSicrediCreds} submit="Salvar e testar conexão" className="grid gap-3 sm:grid-cols-2">
            <fieldset className="sm:col-span-2">
              <legend className={label}>Ambiente</legend>
              <div className="flex flex-wrap gap-4">
                <label className={check}>
                  <input type="radio" name="env" value="producao" defaultChecked={sc.env === "producao"} className="accent-[#d4a84b]" /> Produção (dinheiro de verdade)
                </label>
                <label className={check}>
                  <input type="radio" name="env" value="homologacao" defaultChecked={sc.env === "homologacao"} className="accent-[#d4a84b]" /> Homologação (teste)
                </label>
              </div>
            </fieldset>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="sc-url">Endereço de homologação (só no teste; o Sicredi informa)</label>
              <input id="sc-url" name="baseUrl" inputMode="url" autoComplete="off" spellCheck={false} placeholder={sc.homologUrl ?? "https://…"} className={input} />
            </div>
            <div>
              <label className={label} htmlFor="sc-id">Client ID</label>
              <input id="sc-id" name="clientId" autoComplete="off" spellCheck={false} placeholder={sc.clientId ?? ""} className={input} />
            </div>
            <div>
              <label className={label} htmlFor="sc-secret">Client Secret {sc.hasSecret && <span className="font-normal text-mute">(vazio mantém)</span>}</label>
              <input id="sc-secret" name="clientSecret" type="password" autoComplete="off" spellCheck={false} placeholder={sc.hasSecret ? "•••••• (enviado)" : ""} className={input} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="sc-key">Chave Pix da barbearia no Sicredi (a mesma cadastrada na adesão)</label>
              <input id="sc-key" name="pixKey" autoComplete="off" spellCheck={false} placeholder={sc.pixKey ?? "CNPJ, e-mail, celular ou chave aleatória"} className={input} />
            </div>
            <div>
              <label className={label} htmlFor="sc-cert">Certificado (.cer / .crt / .pem)</label>
              <input id="sc-cert" name="cert" type="file" accept=".cer,.crt,.pem,.der" className="block w-full text-sm text-cream-2 file:mr-3 file:rounded-full file:border file:border-line-2 file:bg-ink file:px-3 file:py-2 file:text-cream" />
            </div>
            <div>
              <label className={label} htmlFor="sc-pk">Chave privada (.key / .pem)</label>
              <input id="sc-pk" name="key" type="file" accept=".key,.pem" className="block w-full text-sm text-cream-2 file:mr-3 file:rounded-full file:border file:border-line-2 file:bg-ink file:px-3 file:py-2 file:text-cream" />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="sc-ca">Cadeia de certificados (opcional, só se o Sicredi mandar)</label>
              <input id="sc-ca" name="ca" type="file" accept=".cer,.crt,.pem" className="block w-full text-sm text-cream-2 file:mr-3 file:rounded-full file:border file:border-line-2 file:bg-ink file:px-3 file:py-2 file:text-cream" />
            </div>
            <p className="text-xs text-mute sm:col-span-2">Campos vazios mantêm o que já foi enviado. O Client Secret e a chave privada ficam guardados criptografados.</p>
          </RowForm>
          {(sc.clientId || sc.hasCert) && (
            <RowForm action={saveSicrediCreds} submit="Apagar credenciais do Sicredi" className="mt-3 flex items-center gap-3">
              <input type="hidden" name="remove" value="1" />
            </RowForm>
          )}
          <div className="mt-5 rounded-xl border border-line bg-ink p-3 text-sm">
            <p className="font-semibold text-cream-2">Aviso de Pix pago (webhook)</p>
            <p className="mt-1 text-xs text-mute">
              Opcional. Sem ele o painel confere o Pix sozinho enquanto o cliente ou o barbeiro estão na tela do QR, e de novo quando o prazo acaba.
            </p>
            <p className="mt-1 text-xs text-mute">
              {sc.webhook
                ? `${new Date(sc.webhook.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · ${sc.webhook.ok ? "✓" : "✗"} ${sc.webhook.detail}`
                : "Ainda não cadastrado."}
            </p>
            <RowForm action={registerSicrediWebhook} submit="Cadastrar aviso no Sicredi" className="mt-2 flex items-center gap-3">
              {null}
            </RowForm>
          </div>
        </details>

        <h3 className="mb-2 mt-6 text-[12px] font-semibold uppercase tracking-[0.2em] text-mute">Pix no agendamento pelo site</h3>
        <RowForm action={saveMercadoPagoPolicy} submit="Salvar regra" className="grid gap-4">
          <fieldset>
            <legend className={label}>Exigir Pix ao marcar</legend>
            <div className="flex flex-wrap gap-4">
              {(
                [
                  ["never", "Nunca (paga na barbearia)"],
                  ["quimicas", "Só nas químicas"],
                  ["always", "Sempre"],
                ] as const
              ).map(([v, l]) => (
                <label key={v} className={check}>
                  <input type="radio" name="policy" value={v} defaultChecked={mp.policy === v} className="accent-[#d4a84b]" /> {l}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className={label}>Quanto cobrar</legend>
            <div className="flex flex-wrap items-center gap-4">
              <label className={check}>
                <input type="radio" name="mode" value="full" defaultChecked={mp.mode === "full"} className="accent-[#d4a84b]" /> Valor inteiro
              </label>
              <label className={check}>
                <input type="radio" name="mode" value="deposit" defaultChecked={mp.mode === "deposit"} className="accent-[#d4a84b]" /> Só um sinal de
              </label>
              <label className="flex items-center gap-1 text-sm text-cream-2">
                <input name="depositPct" inputMode="numeric" defaultValue={mp.depositPct} aria-label="Porcentagem do sinal" className={`${sm} w-[72px]`} /> %
              </label>
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor="mp-min">Minutos para pagar (senão o horário é cancelado e liberado)</label>
              <input id="mp-min" name="minutes" type="number" min={5} max={120} defaultValue={mp.minutes} className={input} />
            </div>
            {mp.provider === "mercadopago" ? (
              <div>
                <label className={label} htmlFor="mp-email">E-mail do pagador (o Mercado Pago exige um; use um da barbearia que não seja o da conta)</label>
                <input id="mp-email" name="payerEmail" type="email" defaultValue={mp.payerEmail} className={input} />
              </div>
            ) : (
              <input type="hidden" name="payerEmail" value={mp.payerEmail} />
            )}
          </div>
          {!mp.ready && <p className="text-xs text-gold">A regra só passa a valer depois que o {mp.label} estiver configurado acima.</p>}
        </RowForm>
      </section>

      {/* Serviços */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Serviços e preços</h2>
        <p className="mb-5 mt-1 text-sm text-mute">A duração define quanto tempo o horário ocupa na agenda. Desmarque “No site” para esconder um serviço.</p>
        <ul className="flex flex-col gap-3">
          {services.map((s) => (
            <li key={s.id} className={`rounded-xl border border-line p-3 ${s.active ? "" : "opacity-60"}`}>
              <RowForm action={saveService} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="id" value={s.id} />
                <label className="min-w-[160px] flex-1">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Nome</span>
                  <input name="name" defaultValue={s.name} className={`${sm} w-full`} required />
                </label>
                <label>
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Tipo</span>
                  <select name="category" defaultValue={s.category} className={sm}>
                    <option value="servico">Serviço</option>
                    <option value="quimica">Química</option>
                  </select>
                </label>
                <label className="w-[96px]">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Minutos</span>
                  <input name="duration" type="number" min={5} max={480} step={5} defaultValue={s.duration_min} className={`${sm} w-full`} required />
                </label>
                <label className="w-[110px]">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Preço (R$)</span>
                  <input name="price" inputMode="decimal" defaultValue={(s.price_cents / 100).toLocaleString("pt-BR")} className={`${sm} w-full`} required />
                </label>
                <div className="flex flex-col gap-1 pb-1">
                  <label className={check}>
                    <input type="checkbox" name="show_duration" defaultChecked={s.show_duration} className="accent-[#d4a84b]" /> Mostrar duração
                  </label>
                  <label className={check}>
                    <input type="checkbox" name="active" defaultChecked={s.active} className="accent-[#d4a84b]" /> No site
                  </label>
                </div>
              </RowForm>
            </li>
          ))}
        </ul>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-gold hover:text-gold-hi">+ Novo serviço</summary>
          <RowForm action={saveService} submit="Criar serviço" className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-line-2 p-3">
            <label className="min-w-[160px] flex-1">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Nome</span>
              <input name="name" className={`${sm} w-full`} required />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Tipo</span>
              <select name="category" className={sm}>
                <option value="servico">Serviço</option>
                <option value="quimica">Química</option>
              </select>
            </label>
            <label className="w-[96px]">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Minutos</span>
              <input name="duration" type="number" min={5} max={480} step={5} defaultValue={30} className={`${sm} w-full`} required />
            </label>
            <label className="w-[110px]">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Preço (R$)</span>
              <input name="price" inputMode="decimal" className={`${sm} w-full`} required />
            </label>
            <label className={`${check} pb-2`}>
              <input type="checkbox" name="show_duration" defaultChecked className="accent-[#d4a84b]" /> Mostrar duração
            </label>
          </RowForm>
        </details>
      </section>

      {/* Barbeiros */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Barbeiros</h2>
        <p className="mb-5 mt-1 text-sm text-mute">Desmarque “Atendendo” para tirar alguém da agenda e do site (o histórico continua).</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {barbers.map((b) => (
            <li key={b.id} className={`rounded-xl border border-line p-3 ${b.active ? "" : "opacity-60"}`}>
              <RowForm action={saveBarber} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="id" value={b.id} />
                <input name="name" defaultValue={b.name} aria-label="Nome do barbeiro" className={`${sm} min-w-[180px] flex-1`} required />
                <label className="w-[92px]">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.12em] text-mute">Comissão %</span>
                  <input
                    name="commission"
                    inputMode="decimal"
                    defaultValue={Number(commissions.find((c) => c.id === b.id)?.pct ?? 0) || ""}
                    placeholder="0"
                    className={`${sm} w-full`}
                  />
                </label>
                <label className={`${check} pb-2`}>
                  <input type="checkbox" name="active" defaultChecked={b.active} className="accent-[#d4a84b]" /> Atendendo
                </label>
              </RowForm>
            </li>
          ))}
        </ul>
        <RowForm action={saveBarber} submit="Adicionar barbeiro" className="mt-4 flex flex-wrap items-end gap-3">
          <input name="name" placeholder="Nome do novo barbeiro" aria-label="Nome do novo barbeiro" className={`${sm} min-w-[220px] flex-1 sm:flex-none`} required />
        </RowForm>
        <p className="mt-3 text-xs text-mute">Barbeiro novo entra com o horário da loja e a logo no lugar da foto. Para trocar a foto, me mande a imagem.</p>
      </section>

      {/* Acessos */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={h2}>Acessos ao painel</h2>
        <p className="mb-5 mt-1 text-sm text-mute">
          <strong className="text-cream-2">Dev</strong> e <strong className="text-cream-2">Dono</strong> veem tudo (com verificação em duas etapas obrigatória). Cada{" "}
          <strong className="text-cream-2">Barbeiro</strong> vê e ajusta só a própria agenda. Cada pessoa troca a própria senha em Segurança.
        </p>
        <ul className="mb-6 flex flex-col gap-3">
          {users.map((u) => {
            const barber = barbers.find((b) => b.id === u.barber_id);
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-line p-3">
                <div className="min-w-[180px] flex-1">
                  <p className="font-semibold">{u.name}</p>
                  <p className="text-xs text-mute">
                    {u.email && <span className="text-cream-2">{u.email} · </span>}
                    {ROLE_LABEL[u.role]}
                    {u.role === "barber" && barber ? ` (${barber.name})` : ""}
                    {u.id === me.id && <span className="text-gold"> · você</span>}
                  </p>
                </div>
                {u.id !== me.id && (u.role !== "dev" || me.role === "dev") && (
                  <>
                    <RowForm action={resetPassword} submit="Trocar senha" className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="user" value={u.id} />
                      <input name="password" type="password" minLength={10} placeholder="Nova senha (mín. 10)" autoComplete="new-password" aria-label={`Nova senha de ${u.name}`} className={`${sm} w-[150px]`} required />
                    </RowForm>
                    <form action={removeUser.bind(null, u.id)}>
                      <button className="text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">Remover</button>
                    </form>
                  </>
                )}
              </li>
            );
          })}
        </ul>

        <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.2em] text-mute">Criar acesso</h3>
        <RowForm action={createUser} submit="Criar acesso" className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="u-role">Tipo de acesso</label>
            <select id="u-role" name="role" className={input} defaultValue="barber">
              <option value="barber">Barbeiro: só a própria agenda</option>
              <option value="owner">Dono: acesso total</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="u-barber">Barbeiro (só para tipo Barbeiro)</label>
            <select id="u-barber" name="barber" className={input} defaultValue="">
              <option value="">Nenhum</option>
              {barbers
                .filter((b) => b.active)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="u-name">Nome (usado para entrar)</label>
            <input id="u-name" name="name" className={input} required />
          </div>
          <div>
            <label className={label} htmlFor="u-email">E-mail</label>
            <input id="u-email" name="email" type="email" autoCapitalize="none" autoComplete="off" className={input} required />
          </div>
          <div>
            <label className={label} htmlFor="u-pass">Senha inicial (mín. 10)</label>
            <input id="u-pass" name="password" type="password" minLength={10} autoComplete="new-password" className={input} required />
          </div>
        </RowForm>
      </section>

    </div>
  );
}
