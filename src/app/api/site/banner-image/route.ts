import type { NextRequest } from "next/server";
import { getBanner } from "@/lib/banner";
import { hasValidKey, unauthorized } from "@/lib/integration";
import { readImage } from "@/lib/media";

// Imagem do banner para o site (o site repassa ao visitante com cache longo). Só serve a imagem do banner atual.
export async function GET(req: NextRequest) {
  if (!hasValidKey(req)) return unauthorized();
  const id = Number(req.nextUrl.searchParams.get("id"));
  const banner = await getBanner();
  if (!id || banner.image_id !== id) return new Response("não encontrado", { status: 404 });
  const img = await readImage(id);
  if (!img) return new Response("não encontrado", { status: 404 });
  return new Response(new Uint8Array(img.data), { headers: { "content-type": img.mime, "cache-control": "no-store" } });
}
