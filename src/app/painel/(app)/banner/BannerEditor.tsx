"use client";

import { startTransition, useActionState, useEffect, useMemo, useState } from "react";
import { card } from "../../ui";
import { generateBannerImage, saveBanner, saveImageKey, type ImageState } from "./actions";

type Initial = {
  active: boolean;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaService: string;
  imageId: number | null;
  startsOn: string;
  endsOn: string;
};
type Ref = { src: string; label: string; group: string };

const IDEAS = [
  "Barbeiro finalizando um degradê perfeito, close no acabamento com navalha",
  "Cadeira de barbeiro vintage de couro preto em um salão escuro com luzes douradas",
  "Toalha quente e espuma de barbear em bancada de mármore preto, clima de barba terapia",
  "Cabelo platinado (nevou) em homem jovem, fundo escuro com brilho dourado",
];
const MAX_REFS = 4;

// Tamanhos maiores nesta tela, para ficar fácil de ler e tocar.
const field =
  "h-14 w-full rounded-xl border border-line-2 bg-ink px-4 text-[17px] text-cream placeholder:text-mute/70 focus:border-gold focus:outline-none disabled:opacity-50";
const fieldLabel = "mb-2 block text-[15px] font-semibold text-cream-2";
const bigBtn =
  "inline-flex min-h-14 items-center justify-center gap-2 rounded-full bg-gold-grad px-8 text-[14px] font-bold uppercase tracking-[0.14em] text-ink transition-[filter] hover:brightness-110 disabled:opacity-50";
const sectionTitle = "font-display text-2xl font-semibold uppercase tracking-[0.03em] md:text-[28px]";
// Mesmo botão do site da agenda.
const siteBtn =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-gold-grad px-7 text-[13px] font-bold uppercase tracking-[0.14em] text-ink";

/** Reduz a foto no próprio navegador (JPEG) antes de enviar: fica leve e passa no limite da Vercel. */
async function shrink(file: File, max = 1024): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.86));
  } catch {
    return file; // formato que o navegador não abre: manda como veio
  }
}

function Msg({ s }: { s?: { error?: string; ok?: string } }) {
  if (s?.error) return <p role="alert" className="text-[15px] text-red-300">{s.error}</p>;
  if (s?.ok) return <p role="status" className="text-[15px] font-semibold text-emerald-300">✓ {s.ok}</p>;
  return null;
}

function fmtUntil(day: string) {
  return day ? day.split("-").reverse().slice(0, 2).join("/") : null;
}

export default function BannerEditor({
  initial,
  services,
  hasImageKey,
  refs,
}: {
  initial: Initial;
  services: string[];
  hasImageKey: boolean;
  refs: Ref[];
}) {
  const [imageId, setImageId] = useState<number | null>(initial.imageId);
  const [title, setTitle] = useState(initial.title);
  const [subtitle, setSubtitle] = useState(initial.subtitle);
  const [ctaLabel, setCtaLabel] = useState(initial.ctaLabel);
  const [endsOn, setEndsOn] = useState(initial.endsOn);
  const [prompt, setPrompt] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState<File[]>([]);
  const [quality, setQuality] = useState<"alta" | "rapida">("alta");

  const [saveState, saveAction, saving] = useActionState(saveBanner, undefined);
  const [genState, genAction, generating] = useActionState<ImageState, FormData>(generateBannerImage, undefined);
  const [keyState, keyAction, savingKey] = useActionState(saveImageKey, undefined);

  useEffect(() => {
    if (genState?.mediaId) setImageId(genState.mediaId);
  }, [genState]);

  const ownUrls = useMemo(() => own.map((f) => URL.createObjectURL(f)), [own]);
  useEffect(() => () => ownUrls.forEach((u) => URL.revokeObjectURL(u)), [ownUrls]);

  const total = picked.length + own.length;
  const toggleRef = (src: string) =>
    setPicked((p) => (p.includes(src) ? p.filter((x) => x !== src) : total >= MAX_REFS ? p : [...p, src]));
  const addOwn = (files: FileList | null) => {
    if (!files) return;
    const room = MAX_REFS - total;
    setOwn((o) => [...o, ...[...files].filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, room))]);
  };
  const until = fmtUntil(endsOn);

  return (
    <div className="flex flex-col gap-8">
      {/* 1. Prévia com o mesmo visual e a mesma proporção do banner no site (lá ele ocupa a largura toda da página) */}
      <section>
        <p className="mb-3 text-[13px] font-semibold uppercase tracking-[0.16em] text-mute">Prévia (como aparece no site · lá ocupa a largura toda da página)</p>
        <div
          className={`relative isolate flex min-h-[420px] items-end overflow-hidden rounded-xl border border-gold/40 md:aspect-[2/1] md:min-h-0 ${
            imageId ? "bg-ink-3" : "bg-ink-2"
          }`}
        >
          {imageId ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/painel/media/${imageId}`} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover object-[50%_30%]" />
              <div className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,rgba(11,10,8,0.95)_0%,rgba(11,10,8,0.55)_45%,rgba(11,10,8,0.1)_100%)] md:bg-[linear-gradient(90deg,rgba(11,10,8,0.92)_0%,rgba(11,10,8,0.6)_40%,rgba(11,10,8,0.05)_100%)]" />
            </>
          ) : (
            <div className="absolute inset-0 -z-10 grid place-items-center text-[15px] text-mute">Sem imagem: gere uma logo abaixo</div>
          )}
          <div className="max-w-[640px] p-7 md:p-12">
            <p className="eyebrow mb-3">
              Promoção{until && <span className="text-cream-2"> · até {until}</span>}
            </p>
            {title && <p className="headline text-[clamp(32px,4.6vw,72px)]">{title}</p>}
            {subtitle && <p className="mt-4 text-[16px] leading-relaxed text-cream-2 md:text-[19px]">{subtitle}</p>}
            <span className={`${siteBtn} mt-8`}>{ctaLabel || "Agendar agora"}</span>
          </div>
        </div>
        {imageId && (
          <button type="button" onClick={() => setImageId(null)} className="mt-3 text-[13px] font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">
            Tirar a imagem
          </button>
        )}
      </section>

      {/* 2. Gerar imagem com IA */}
      <form
        action={genAction}
        onSubmit={async (e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          fd.delete("own");
          for (const [i, f] of own.entries()) fd.append("own", new File([await shrink(f)], `foto${i}.jpg`, { type: "image/jpeg" }));
          startTransition(() => genAction(fd));
        }}
        className={`${card} flex flex-col gap-6 p-6 md:p-8`}
      >
        <div>
          <h2 className={sectionTitle}>Gerar imagem com IA (grátis)</h2>
          <p className="mt-1 text-[15px] text-mute">O painel já pede estilo preto e dourado e nenhuma letra na imagem: o título e o texto entram por cima.</p>
        </div>
        {!hasImageKey && (
          <p className="rounded-xl border border-gold/50 bg-gold/10 px-4 py-3 text-[15px]">Primeiro cole o código da conta e a chave da Cloudflare no fim da página.</p>
        )}

        <div className="grid gap-8 xl:grid-cols-2">
          {/* Descrição */}
          <div className="flex flex-col gap-3">
            <label className={fieldLabel} htmlFor="b-prompt">
              Descreva a imagem
            </label>
            <textarea
              id="b-prompt"
              name="prompt"
              rows={5}
              maxLength={600}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ex.: barbeiro sorrindo de braços cruzados na frente da cadeira"
              className={`${field} h-auto py-3 leading-relaxed`}
            />
            <p className="text-[13px] text-mute">Ideias (toque para usar):</p>
            <div className="flex flex-wrap gap-2">
              {IDEAS.map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPrompt(i)}
                  className="rounded-full border border-line-2 px-3.5 py-2 text-left text-[13px] text-cream-2 hover:border-gold"
                >
                  {i}
                </button>
              ))}
            </div>
          </div>

          {/* Referências */}
          <div className="flex flex-col gap-5">
            <div>
              <p className={fieldLabel}>
                Fotos de referência <span className="font-normal text-mute">(opcional, até {MAX_REFS} no total)</span>
              </p>
              <p className="text-[14px] text-mute">A IA tenta manter o rosto, o cabelo e o visual das pessoas das fotos escolhidas.</p>
            </div>

            {/* Foto do próprio usuário */}
            <div>
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-mute">Sua foto</p>
              <div className="flex flex-wrap items-center gap-3">
                {own.map((f, i) => (
                  <div key={ownUrls[i]} className="relative w-[110px] overflow-hidden rounded-xl border-2 border-gold">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={ownUrls[i]} alt="" className="aspect-square w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setOwn((o) => o.filter((x) => x !== f))}
                      className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-ink/90 text-[14px] text-cream hover:text-red-300"
                      aria-label="Tirar esta foto"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                {total < MAX_REFS && (
                  <label className="grid h-[110px] w-[110px] cursor-pointer place-items-center rounded-xl border-2 border-dashed border-line-2 text-center text-[13px] text-cream-2 hover:border-gold">
                    <span>
                      <span className="block text-2xl leading-none">+</span>
                      Enviar foto
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="sr-only"
                      onChange={(e) => {
                        addOwn(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>
            </div>

            {/* Fotos do site */}
            {[...new Set(refs.map((r) => r.group))].map((g) => (
              <div key={g}>
                <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.14em] text-mute">Do site · {g}</p>
                <div className="flex flex-wrap gap-3">
                  {refs
                    .filter((r) => r.group === g)
                    .map((r) => {
                      const on = picked.includes(r.src);
                      return (
                        <button
                          key={r.src}
                          type="button"
                          onClick={() => toggleRef(r.src)}
                          aria-pressed={on}
                          title={r.label}
                          className={`relative w-[110px] overflow-hidden rounded-xl border-2 text-left ${on ? "border-gold" : "border-line-2 opacity-80 hover:opacity-100"}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/painel/foto-site?src=${encodeURIComponent(r.src)}`} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                          <span className="block truncate bg-ink-3 px-2 py-1 text-[13px] text-cream-2">{r.label}</span>
                          {on && <span className="absolute right-1.5 top-1.5 rounded-full bg-gold px-2 text-[13px] font-bold text-ink">✓</span>}
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
            {picked.map((src) => (
              <input key={src} type="hidden" name="ref" value={src} />
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-5 border-t border-line pt-6">
          <fieldset>
            <legend className={fieldLabel}>Qualidade</legend>
            <div className="flex flex-wrap gap-3">
              {(
                [
                  ["alta", "Alta", "Segue melhor as fotos · umas 7 por dia"],
                  ["rapida", "Rápida", "Para testar ideias · umas 60 por dia"],
                ] as const
              ).map(([v, t, d]) => (
                <label
                  key={v}
                  className={`flex min-w-[240px] flex-1 cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 ${quality === v ? "border-gold bg-gold/10" : "border-line-2"}`}
                >
                  <input type="radio" name="quality" value={v} checked={quality === v} onChange={() => setQuality(v)} className="h-5 w-5 accent-[#d4a84b]" />
                  <span>
                    <span className="block text-[17px] font-semibold">{t}</span>
                    <span className="block text-[13px] text-mute">{d}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-4">
            <button className={bigBtn} disabled={generating || !hasImageKey}>
              {generating ? (quality === "alta" ? "Gerando (até 40 segundos)…" : "Gerando (uns 20 segundos)…") : "Gerar imagem"}
            </button>
            {total > 0 && <span className="text-[14px] text-cream-2">{total === 1 ? "1 foto de referência" : `${total} fotos de referência`}</span>}
            <Msg s={genState} />
          </div>
          {genState?.seen && genState.seen.length > 0 && (
            <div className="rounded-xl border border-line-2 bg-ink px-4 py-3">
              <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-mute">A IA viu nas fotos de referência</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] text-cream-2">
                {genState.seen.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ol>
              <p className="mt-2 text-[13px] text-mute">Se a descrição não bate com a foto, escolha outra foto de referência (de frente e bem iluminada funciona melhor).</p>
            </div>
          )}
        </div>
      </form>

      {/* 3. Textos e publicação */}
      <form action={saveAction} className={`${card} grid gap-6 p-6 md:grid-cols-2 md:p-8`}>
        <h2 className={`${sectionTitle} md:col-span-2`}>Textos do banner</h2>
        <input type="hidden" name="image_id" value={imageId ?? ""} />
        <div className="md:col-span-2">
          <label className={fieldLabel} htmlFor="b-title">
            Título
          </label>
          <input id="b-title" name="title" maxLength={70} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Corte + barba por R$ 60" className={field} />
        </div>
        <div className="md:col-span-2">
          <label className={fieldLabel} htmlFor="b-sub">
            Texto
          </label>
          <input
            id="b-sub"
            name="subtitle"
            maxLength={160}
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="Ex.: Só de segunda a quarta, até o fim do mês."
            className={field}
          />
        </div>
        <div>
          <label className={fieldLabel} htmlFor="b-cta">
            Texto do botão
          </label>
          <input id="b-cta" name="cta_label" maxLength={30} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder="Ex.: Quero agendar" className={field} />
        </div>
        <div>
          <label className={fieldLabel} htmlFor="b-svc">
            O botão leva para
          </label>
          <select id="b-svc" name="cta_service" defaultValue={initial.ctaService} className={field}>
            <option value="">Agendamento (o cliente escolhe o serviço)</option>
            {services.map((s) => (
              <option key={s} value={s}>
                Agendar {s}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={fieldLabel} htmlFor="b-start">
            Mostrar a partir de (opcional)
          </label>
          <input id="b-start" name="starts_on" type="date" defaultValue={initial.startsOn} className={`${field} [color-scheme:dark]`} />
        </div>
        <div>
          <label className={fieldLabel} htmlFor="b-end">
            Até (opcional)
          </label>
          <input id="b-end" name="ends_on" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={`${field} [color-scheme:dark]`} />
        </div>
        <label className="flex cursor-pointer items-center gap-4 rounded-xl border border-line-2 px-4 py-4 md:col-span-2">
          <input type="checkbox" name="active" defaultChecked={initial.active} className="h-6 w-6 accent-[#d4a84b]" />
          <span className="text-[17px] font-semibold">Mostrar o banner no site</span>
        </label>
        <div className="flex flex-wrap items-center gap-4 md:col-span-2">
          <button className={bigBtn} disabled={saving}>
            {saving ? "Salvando…" : "Salvar banner"}
          </button>
          <Msg s={saveState} />
        </div>
      </form>

      {/* 4. Chave da Cloudflare (gerador de imagens grátis) */}
      <details className={`${card} p-6 md:p-8`} open={!hasImageKey}>
        <summary className={`cursor-pointer ${sectionTitle} !text-xl`}>Chave do gerador de imagens {hasImageKey ? "✓" : ""}</summary>
        <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-[15px] text-cream-2">
          <li>Crie uma conta grátis em dash.cloudflare.com (não pede cartão).</li>
          <li>No menu, abra “AI” → “Workers AI” e clique em “Use REST API”.</li>
          <li>Copie o “Account ID” e cole no primeiro campo.</li>
          <li>Clique em “Create a Workers AI API Token”, confirme e copie a chave para o segundo campo.</li>
        </ol>
        <form action={keyAction} className="mt-5 flex flex-wrap items-end gap-4">
          <div className="min-w-[240px] flex-1">
            <label className={fieldLabel} htmlFor="cf-account">
              Código da conta (Account ID)
            </label>
            <input id="cf-account" name="account" autoComplete="off" spellCheck={false} className={field} required />
          </div>
          <div className="min-w-[240px] flex-1">
            <label className={fieldLabel} htmlFor="cf-key">
              {hasImageKey ? "Trocar a chave" : "Chave (API Token)"}
            </label>
            <input id="cf-key" name="key" type="password" autoComplete="off" className={field} required />
          </div>
          <button className={bigBtn} disabled={savingKey}>
            Salvar chave
          </button>
        </form>
        {hasImageKey && (
          <form action={keyAction} className="mt-4">
            <input type="hidden" name="remove" value="1" />
            <button className="text-[13px] font-semibold uppercase tracking-[0.14em] text-mute hover:text-red-300">Remover chave</button>
          </form>
        )}
        <div className="mt-4">
          <Msg s={keyState} />
        </div>
        <p className="mt-4 text-[14px] text-mute">
          A conta grátis da Cloudflare gera cerca de 60 imagens por dia sem custo. Se acabar, volta no dia seguinte. Não chega cobrança.
        </p>
      </details>
    </div>
  );
}
