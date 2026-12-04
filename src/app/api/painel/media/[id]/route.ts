import { getUser } from "@/lib/auth";
import { readImage } from "@/lib/media";

// Prévia das imagens no painel (só para quem está logado).
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getUser())) return new Response("não autorizado", { status: 401 });
  const img = await readImage(Number((await params).id));
  if (!img) return new Response("não encontrado", { status: 404 });
  return new Response(new Uint8Array(img.data), { headers: { "content-type": img.mime, "cache-control": "private, max-age=3600" } });
}
