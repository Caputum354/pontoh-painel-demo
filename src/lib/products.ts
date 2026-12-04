import { q } from "./db";

// Produtos da barbearia (tabela products, db/008_produtos.sql). Página: Painel → Produtos. Vitrine: site da agenda.

export type Product = {
  id: number;
  name: string;
  category: string | null;
  description: string | null;
  price_cents: number;
  cost_cents: number | null;
  stock: number | null; // null = não controla estoque
  stock_min: number | null;
  image_id: number | null;
  show_on_site: boolean;
  active: boolean;
};

export type StockLevel = "ok" | "baixo" | "esgotado" | "sem-controle";

export function stockLevel(p: Pick<Product, "stock" | "stock_min">): StockLevel {
  if (p.stock === null) return "sem-controle";
  if (p.stock <= 0) return "esgotado";
  if (p.stock_min !== null && p.stock <= p.stock_min) return "baixo";
  return "ok";
}

export async function listProducts(): Promise<Product[]> {
  return q<Product>(
    `select id, name, category, description, price_cents, cost_cents, stock, stock_min, image_id, show_on_site, active
       from products order by active desc, sort, lower(name)`,
  );
}

/** O que aparece no site: ativos e marcados "No site". Sem preço de custo. */
export async function listSiteProducts() {
  const rows = await q<Pick<Product, "id" | "name" | "category" | "description" | "price_cents" | "image_id" | "stock">>(
    `select id, name, category, description, price_cents, image_id, stock
       from products where active and show_on_site order by sort, lower(name)`,
  );
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    description: p.description,
    price: p.price_cents,
    imageId: p.image_id,
    soldOut: p.stock !== null && p.stock <= 0,
  }));
}

/** Confere se a imagem é a foto de um produto que está no site (para a rota pública de imagem). */
export async function isSiteProductImage(imageId: number): Promise<boolean> {
  const [row] = await q("select 1 from products where image_id = $1 and active and show_on_site", [imageId]);
  return Boolean(row);
}
