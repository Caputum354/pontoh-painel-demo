"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireOwner } from "@/lib/auth";
import { q } from "@/lib/db";
import { DEMO, DEMO_BLOCKED } from "@/lib/demo";
import { generateImage, saveAiCreds } from "@/lib/imagegen";
import { notifySite } from "@/lib/integration";
import { storeImage } from "@/lib/media";
import { fetchSiteImage, isSiteImg, toRefPng } from "@/lib/site-images";
import { isDay } from "@/lib/time";

export type ImageState = { error?: string; ok?: string; mediaId?: number; seen?: string[] } | undefined;
type FormState = { error?: string; ok?: string } | undefined;

const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max) || null;

export async function saveBanner(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const starts = String(f.get("starts_on") ?? "");
  const ends = String(f.get("ends_on") ?? "");
  if ((starts && !isDay(starts)) || (ends && !isDay(ends))) return { error: "Data inválida." };
  if (starts && ends && ends < starts) return { error: "O fim da promoção precisa ser depois do início." };
  const imageId = Number(f.get("image_id")) || null;
  const title = text(f, "title", 70);
  const active = f.get("active") === "on";
  if (active && !imageId && !title) return { error: "Coloque pelo menos uma imagem ou um título antes de ligar o banner." };
  await q(
    `update site_banner set active = $1, title = $2, subtitle = $3, cta_label = $4, cta_service = $5, image_id = $6,
       starts_on = $7, ends_on = $8, updated_at = now() where id = 1`,
    [active, title, text(f, "subtitle", 160), text(f, "cta_label", 30), text(f, "cta_service", 60), imageId, starts || null, ends || null],
  );
  // Apaga imagens antigas que não estão mais em uso, para o banco ficar leve.
  // (Fotos de produtos ficam: são de outra página.)
  await q(
    `delete from media where id <> coalesce((select image_id from site_banner where id = 1), 0)
       and id not in (select image_id from products where image_id is not null)
       and created_at < now() - interval '1 day'`,
  );
  await audit(user, active ? "Atualizou o banner do site" : "Desligou o banner do site", title ?? undefined);
  await notifySite();
  revalidatePath("/painel/banner");
  return { ok: active ? "Banner salvo e publicado no site." : "Banner salvo (desligado: não aparece no site)." };
}

/** Gera a imagem do banner (Cloudflare, grátis) a partir da descrição. */
export async function generateBannerImage(_: ImageState, f: FormData): Promise<ImageState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireOwner();
  const idea = String(f.get("prompt") ?? "").trim().slice(0, 600);
  if (idea.length < 5) return { error: "Descreva a imagem que você quer." };
  const srcs = [...new Set(f.getAll("ref"))].filter(isSiteImg);
  const own = f.getAll("own").filter((x): x is File => x instanceof File && x.size > 0);
  if (srcs.length + own.length > 4) return { error: "Use no máximo 4 fotos de referência no total." };
  if (own.some((x) => x.size > 6 * 1024 * 1024 || !/^image\//.test(x.type))) return { error: "A foto enviada precisa ser uma imagem de até 6 MB." };
  try {
    const refs = await Promise.all([
      ...own.map(async (x) => toRefPng(Buffer.from(await x.arrayBuffer())).catch(() => {
        throw new Error("Não consegui ler a foto enviada. Tente outra (JPG ou PNG).");
      })),
      ...srcs.map((src) => fetchSiteImage(src, 500, "png")),
    ]);
    const quality = f.get("quality") === "rapida" ? "rapida" : "alta";
    const { image, seen } = await generateImage(idea, refs, quality);
    const id = await storeImage(image, "ia");
    await audit(user, "Gerou imagem para o banner", idea.slice(0, 120));
    return { ok: "Imagem gerada. Se gostar, salve o banner; se não, gere outra.", mediaId: id, seen };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Não consegui gerar a imagem agora." };
  }
}

export async function saveImageKey(_: FormState, f: FormData): Promise<FormState> {
  if (DEMO) return { error: DEMO_BLOCKED };
  const user = await requireOwner();
  if (f.get("remove") === "1") {
    await saveAiCreds(null);
    await audit(user, "Removeu a chave da Cloudflare (imagens)");
    revalidatePath("/painel/banner");
    return { ok: "Chave removida." };
  }
  const accountId = String(f.get("account") ?? "").trim().toLowerCase();
  const token = String(f.get("key") ?? "").trim();
  if (!/^[0-9a-f]{32}$/.test(accountId)) return { error: "O código da conta (Account ID) tem 32 letras e números. Copie de novo da Cloudflare." };
  if (token.length < 30 || /\s/.test(token)) return { error: "Essa chave não parece válida. Copie de novo da Cloudflare." };
  await saveAiCreds({ accountId, token });
  await audit(user, "Cadastrou a chave da Cloudflare (imagens)");
  revalidatePath("/painel/banner");
  return { ok: "Chave salva (guardada criptografada). Já pode gerar imagens." };
}
