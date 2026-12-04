import QRCode from "qrcode";
import { currentSessionId, isAdmin, requireUser, ROLE_LABEL } from "@/lib/auth";
import { q } from "@/lib/db";
import { TZ } from "@/lib/time";
import { openSecret, otpauthUrl } from "@/lib/totp";
import { btn, btnOutline, card, pageTitle } from "../../ui";
import { endOthers, endSessionById, startTotp } from "./actions";
import { ConfirmTotpForm, DisableForm, EmailForm, PasswordForm, RegenerateForm } from "./Forms";

const h2 = "font-display text-xl font-semibold uppercase tracking-[0.03em]";

function device(ua: string | null) {
  if (!ua) return "Aparelho desconhecido";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : "Outro";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "navegador";
  return `${br} · ${os}`;
}

export default async function SegurancaPage() {
  const user = await requireUser({ allowNo2fa: true });
  const isOwner = isAdmin(user);
  const current = await currentSessionId();

  const [[row], sessions, log] = await Promise.all([
    q<{ totp_secret: string | null; totp_enabled: boolean; codes_left: number; email: string | null }>(
      "select totp_secret, totp_enabled, cardinality(recovery_codes) codes_left, email from users where id = $1",
      [user.id],
    ),
    q<{ id: string; ip: string | null; user_agent: string | null; created: string; seen: string }>(
      `select id, ip, user_agent,
              to_char(created_at at time zone '${TZ}', 'DD/MM HH24:MI') created,
              to_char(last_seen at time zone '${TZ}', 'DD/MM HH24:MI') seen
       from sessions where user_id = $1 and expires_at > now() order by last_seen desc`,
      [user.id],
    ),
    isOwner
      ? q<{ id: number; at: string; user_name: string | null; action: string; details: string | null; ip: string | null }>(
          `select id, to_char(at at time zone '${TZ}', 'DD/MM HH24:MI') at, user_name, action, details, ip
           from audit_log order by id desc limit 80`,
        )
      : Promise.resolve([]),
  ]);
  const [attempts] = isOwner
    ? await q<{ failed: number }>("select count(*)::int failed from login_attempts where not ok and at > now() - interval '24 hours'")
    : [{ failed: 0 }];

  const pendingSecret = !row.totp_enabled && row.totp_secret ? openSecret(row.totp_secret) : null;
  const qrSvg = pendingSecret
    ? await QRCode.toString(otpauthUrl(pendingSecret, user.name), { type: "svg", margin: 1, color: { dark: "#0b0a08", light: "#f3eee4" } })
    : null;

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className={pageTitle}>Segurança</h1>
        <p className="mt-1 text-sm text-mute">Proteja o acesso ao painel e veja onde sua conta está conectada.</p>
      </div>

      {isOwner && !row.totp_enabled && (
        <p role="alert" className="rounded-2xl border border-gold/60 bg-gold/10 p-4 text-sm leading-relaxed text-cream">
          <strong className="text-gold-hi">Falta um passo para liberar o painel.</strong> A conta {ROLE_LABEL[user.role]} vê ganhos e dados de clientes, por isso exige a
          verificação em duas etapas. Leva 1 minuto.
        </p>
      )}

      {/* 2FA */}
      <section className={`${card} p-5 md:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={h2}>Verificação em duas etapas</h2>
          {row.totp_enabled ? (
            <span className="rounded-full border border-emerald-400/50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-300">✓ Ativada</span>
          ) : (
            <span className="rounded-full border border-line-2 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-mute">Desativada</span>
          )}
        </div>
        <p className="mb-5 mt-1 text-sm leading-relaxed text-mute">
          Além da senha, o painel pede um código de 6 dígitos que muda a cada 30 segundos no seu celular. Mesmo que alguém descubra a senha, não consegue
          entrar.
        </p>

        {row.totp_enabled ? (
          <div className="flex flex-col gap-6">
            <p className="text-sm text-cream-2">
              Códigos de recuperação restantes: <strong className={row.codes_left <= 2 ? "text-red-300" : "text-cream"}>{row.codes_left}</strong>
            </p>
            <RegenerateForm />
            {!isOwner && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">Desativar</summary>
                <div className="mt-3">
                  <DisableForm />
                </div>
              </details>
            )}
          </div>
        ) : pendingSecret && qrSvg ? (
          <div className="grid gap-6 md:grid-cols-[220px_1fr]">
            <div>
              <div className="w-[200px] overflow-hidden rounded-xl" dangerouslySetInnerHTML={{ __html: qrSvg }} />
              <p className="mt-3 text-xs text-mute">Não consegue escanear? Digite esta chave no app:</p>
              <p className="mt-1 break-all font-mono text-sm tracking-wider text-cream">{pendingSecret.match(/.{1,4}/g)!.join(" ")}</p>
            </div>
            <div className="flex flex-col gap-4">
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-cream-2">
                <li>
                  Instale no celular o <strong>Google Authenticator</strong> (ou Microsoft Authenticator / Authy).
                </li>
                <li>No app, toque em “+” e escolha “Ler código QR”. Aponte para o quadrado ao lado.</li>
                <li>Digite abaixo o código de 6 dígitos que apareceu para “Ponto.H Painel”.</li>
              </ol>
              <ConfirmTotpForm isOwner={isOwner} />
            </div>
          </div>
        ) : (
          <form action={startTotp}>
            <button className={btn}>Ativar verificação em duas etapas</button>
          </form>
        )}
      </section>

      {/* E-mail */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={`${h2} mb-1`}>Meu e-mail</h2>
        <p className="mb-5 text-sm text-mute">
          Você pode entrar no painel com o e-mail ou com o seu nome, <strong className="text-cream-2">{user.name}</strong>.
          {!row.email && <span className="text-gold"> Ainda sem e-mail cadastrado.</span>}
        </p>
        <EmailForm login={row.email ?? user.name} email={row.email} />
      </section>

      {/* Senha */}
      <section className={`${card} p-5 md:p-6`}>
        <h2 className={`${h2} mb-1`}>Minha senha</h2>
        <p className="mb-5 text-sm text-mute">Ao trocar, os outros aparelhos conectados saem automaticamente.</p>
        <PasswordForm login={row.email ?? user.name} />
      </section>

      {/* Sessões */}
      <section className={`${card} p-5 md:p-6`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className={h2}>Aparelhos conectados</h2>
          {sessions.length > 1 && (
            <form action={endOthers}>
              <button className={btnOutline}>Desconectar os outros</button>
            </form>
          )}
        </div>
        <ul className="flex flex-col gap-2">
          {sessions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-line px-4 py-3 text-sm">
              <span className="min-w-[160px] font-semibold">{device(s.user_agent)}</span>
              <span className="text-mute">
                entrou {s.created} · último uso {s.seen}
                {s.ip ? ` · IP ${s.ip}` : ""}
              </span>
              {s.id === current ? (
                <span className="ml-auto text-[11px] font-bold uppercase tracking-[0.12em] text-emerald-300">Este aparelho</span>
              ) : (
                <form action={endSessionById.bind(null, s.id)} className="ml-auto">
                  <button className="text-xs font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">Desconectar</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-mute">Cada login vale até 14 dias; sem uso por 3 dias, é preciso entrar de novo.</p>
      </section>

      {/* Registro (Dev e Dono) */}
      {isOwner && (
        <section className={`${card} p-5 md:p-6`}>
          <h2 className={`${h2} mb-1`}>Atividade recente</h2>
          <p className="mb-4 text-sm text-mute">
            Tudo que é feito no painel fica registrado. Senhas erradas nas últimas 24 h:{" "}
            <strong className={attempts.failed >= 10 ? "text-red-300" : "text-cream"}>{attempts.failed}</strong>
          </p>
          {log.length === 0 ? (
            <p className="text-sm text-mute">Nada registrado ainda.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {log.map((l) => (
                <li key={l.id} className="flex flex-col gap-0.5 py-2.5 md:flex-row md:items-baseline md:gap-4">
                  <span className="flex flex-none items-baseline gap-3 md:w-[260px]">
                    <span className="whitespace-nowrap tabular-nums text-mute">{l.at}</span>
                    <span className="truncate font-semibold">{l.user_name ?? "—"}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    {l.action}
                    {l.details && <span className="text-mute"> · {l.details}</span>}
                  </span>
                  {l.ip && <span className="whitespace-nowrap text-xs text-mute">{l.ip}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
