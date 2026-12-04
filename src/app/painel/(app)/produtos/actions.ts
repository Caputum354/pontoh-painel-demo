"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireOwner } from "@/lib/auth";
import { parseMoney } from "@/lib/caixa";
import { q } from "@/lib/db";
import { notifySite } from "@/lib/integration";
import { storeImage } from "@/lib/media";
import type { FormState } from "../../actions";

const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().replace(/\s+/g, " ").slice(0, max) || null;

/** Campo de número inteiro opcional: "" → null; inválido → undefined. */
function optInt(f: FormData, k: string, min: number, max: number): number | null | undefined {
  const raw = String(f.get(k) ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}

async function refresh() {
  revalidatePath("/painel/produtos");
  await notifySite();
}

export async function saveProduct(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("id")) || null;
  const name = text(f, "name", 80);
  if (!name) return { error: "Informe o nome do produto." };
  const price = parseMoney(f.get("price"));
  if (price === null) return { error: "Preço de venda inválido. Ex.: 45 ou 45,90" };
  const costRaw = String(f.get("cost") ?? "").trim();
  const cost = costRaw ? parseMoney(costRaw) : null;
  if (costRaw && cost === null) return { error: "Preço de custo inválido. Ex.: 12,50" };
  const stock = optInt(f, "stock", -9999, 99999);
  if (stock === undefined) return { error: "Estoque precisa ser um número inteiro." };
  const stockMin = optInt(f, "stock_min", 0, 99999);
  if (stockMin === undefined) return { error: "Estoque mínimo precisa ser um número inteiro (0 ou mais)." };
  const category = text(f, "category", 40);
  const description = String(f.get("description") ?? "").trim().slice(0, 400) || null;
  const showOnSite = f.get("show_on_site") === "on";
  const active = id ? f.get("active") === "on" : true;

  const photo = f.get("photo");
  let photoId: number | null = null;
  if (photo instanceof File && photo.size > 0) {
    if (!/^image\//.test(photo.type) || photo.size > 8 * 1024 * 1024) return { error: "A foto precisa ser uma imagem de até 8 MB." };
    try {
      photoId = await storeImage(Buffer.from(await photo.arrayBuffer()), "upload");
    } catch {
      return { error: "Não consegui ler a foto. Tente outra (JPG ou PNG)." };
    }
  }

  if (id) {
    const [old] = await q<{ image_id: number | null }>("select image_id from products where id = $1", [id]);
    if (!old) return { error: "Produto não encontrado (talvez já tenha sido excluído)." };
    const imageId = photoId ?? (f.get("remove_photo") === "on" ? null : old.image_id);
    await q(
      `update products set name = $2, category = $3, description = $4, price_cents = $5, cost_cents = $6, stock = $7, stock_min = $8,
         image_id = $9, show_on_site = $10, active = $11, updated_at = now() where id = $1`,
      [id, name, category, description, price, cost, stock, stockMin, imageId, showOnSite, active],
    );
    if (old.image_id && old.image_id !== imageId) await q("delete from media where id = $1", [old.image_id]);
  } else {
    await q(
      `insert into products (name, category, description, price_cents, cost_cents, stock, stock_min, image_id, show_on_site, sort)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce((select max(sort) from products), 0) + 1)`,
      [name, category, description, price, cost, stock, stockMin, photoId, showOnSite],
    );
  }
  await audit(user, id ? "Alterou produto" : "Cadastrou produto", `${name} · R$ ${(price / 100).toFixed(2)}${photoId ? " · foto nova" : ""}`);
  await refresh();
  return { ok: id ? "Produto salvo." : "Produto cadastrado." };
}

/** Botões rápidos de estoque (+1 / −1). */
export async function bumpStock(_: FormState, f: FormData): Promise<FormState> {
  await requireOwner();
  const id = Number(f.get("id"));
  const delta = Number(f.get("delta"));
  if (!id || ![-1, 1].includes(delta)) return { error: "Pedido inválido." };
  await q("update products set stock = coalesce(stock, 0) + $2, updated_at = now() where id = $1", [id, delta]);
  await refresh();
  return { ok: delta > 0 ? "+1" : "−1" };
}

export async function deleteProduct(_: FormState, f: FormData): Promise<FormState> {
  const user = await requireOwner();
  const id = Number(f.get("id"));
  const [row] = await q<{ name: string; image_id: number | null }>("delete from products where id = $1 returning name, image_id", [id]);
  if (!row) return { error: "Produto não encontrado." };
  if (row.image_id) await q("delete from media where id = $1", [row.image_id]);
  await audit(user, "Excluiu produto", row.name);
  await refresh();
  return { ok: "Produto excluído." };
}
