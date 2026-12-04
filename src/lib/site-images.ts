import sharp from "sharp";

// Fotos do site (barbeiros, serviços, equipe) usadas como referência no gerador de imagens do banner.
// Só aceita caminhos da pasta /img do site, para o painel nunca buscar endereços de fora.

const SAFE = /^\/img\/[a-z0-9-]+\.(webp|png|jpe?g)$/;

export function isSiteImg(src: unknown): src is string {
  return typeof src === "string" && SAFE.test(src);
}

/** Baixa a foto do site e reduz para caber em maxSide x maxSide (WebP ou PNG). */
export async function fetchSiteImage(src: string, maxSide: number, format: "webp" | "png" = "webp"): Promise<Buffer> {
  const base = process.env.SITE_URL;
  if (!base || !isSiteImg(src)) throw new Error("Foto do site indisponível.");
  const res = await fetch(new URL(src, base), { signal: AbortSignal.timeout(10_000), next: { revalidate: 86_400 } });
  if (!res.ok) throw new Error("Não consegui abrir uma das fotos do site.");
  const img = sharp(Buffer.from(await res.arrayBuffer())).resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
  return format === "png" ? img.png().toBuffer() : img.webp({ quality: 78 }).toBuffer();
}

/** Prepara uma foto enviada pelo usuário para servir de referência (PNG menor que 512 px). */
export async function toRefPng(input: Buffer): Promise<Buffer> {
  return sharp(input, { failOn: "error" }).rotate().resize({ width: 500, height: 500, fit: "inside", withoutEnlargement: true }).png().toBuffer();
}
