import type { NextRequest } from "next/server";
import { hasValidKey, unauthorized } from "@/lib/integration";
import { readImage } from "@/lib/media";
import { isSiteProductImage } from "@/lib/products";

// Foto de produto para o site (o site repassa ao visitante com cache longo). Só serve fotos de produtos que estão no site.
export async function GET(req: NextRequest) {
  if (!hasValidKey(req)) return unauthorized();
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0 || !(await isSiteProductImage(id))) return new Response("não encontrado", { status: 404 });
  const img = await readImage(id);
  if (!img) return new Response("não encontrado", { status: 404 });
  return new Response(new Uint8Array(img.data), { headers: { "content-type": img.mime, "cache-control": "no-store" } });
}
