import { getUser } from "@/lib/auth";
import { fetchSiteImage, isSiteImg } from "@/lib/site-images";

// Miniatura de uma foto do site para escolher como referência no gerador do banner (só para quem está logado).
export async function GET(req: Request) {
  if (!(await getUser())) return new Response("não autorizado", { status: 401 });
  const src = new URL(req.url).searchParams.get("src");
  if (!isSiteImg(src)) return new Response("caminho inválido", { status: 400 });
  try {
    const data = await fetchSiteImage(src, 240);
    return new Response(new Uint8Array(data), { headers: { "content-type": "image/webp", "cache-control": "private, max-age=86400" } });
  } catch {
    return new Response("não encontrado", { status: 404 });
  }
}
