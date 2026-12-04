import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { listProducts, stockLevel, type StockLevel } from "@/lib/products";
import { fmtMoney } from "@/lib/time";
import { card, pageTitle } from "../../ui";
import { DeleteProduct, ProductForm, StockButtons } from "./ProductForm";

export const metadata = { title: "Produtos · Painel" };

const FILTERS = { todos: "Todos", baixo: "Estoque baixo", esgotado: "Esgotados", fora: "Fora do site" } as const;
type Filter = keyof typeof FILTERS;

const BADGE: Record<StockLevel, { text: string; cls: string } | null> = {
  ok: null,
  "sem-controle": null,
  baixo: { text: "Estoque baixo", cls: "border-gold/50 bg-gold/10 text-gold-hi" },
  esgotado: { text: "Esgotado", cls: "border-red-400/50 bg-red-400/10 text-red-300" },
};

export default async function ProdutosPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  await requireOwner();
  const { f } = await searchParams;
  const filter: Filter = f && f in FILTERS ? (f as Filter) : "todos";
  const products = await listProducts();
  const categories = [...new Set(products.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort();

  const count: Record<Filter, number> = {
    todos: products.length,
    baixo: products.filter((p) => p.active && stockLevel(p) === "baixo").length,
    esgotado: products.filter((p) => p.active && stockLevel(p) === "esgotado").length,
    fora: products.filter((p) => !p.active || !p.show_on_site).length,
  };
  const shown = products.filter((p) =>
    filter === "todos" ? true : filter === "fora" ? !p.active || !p.show_on_site : p.active && stockLevel(p) === filter,
  );
  const stockValue = products.reduce((sum, p) => sum + (p.active && p.stock && p.stock > 0 ? p.stock * p.price_cents : 0), 0);

  return (
    <div className="mx-auto flex max-w-[1192px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className={pageTitle}>Produtos</h1>
          <p className="mt-1 text-[15px] text-mute">Pomadas, óleos, shampoos… Os marcados “Mostrar no site” aparecem na vitrine da agenda, com foto e preço.</p>
        </div>
        {stockValue > 0 && (
          <p className="text-right text-[14px] text-mute">
            Valor em estoque (preço de venda)
            <span className="block font-display text-[26px] font-semibold text-gold-hi tabular-nums">{fmtMoney(stockValue)}</span>
          </p>
        )}
      </header>

      <details className={`${card} p-5 md:p-6`} open={products.length === 0}>
        <summary className="cursor-pointer font-display text-xl font-semibold uppercase tracking-[0.03em] text-gold hover:text-gold-hi">+ Cadastrar produto</summary>
        <div className="mt-5">
          <ProductForm categories={categories} />
        </div>
      </details>

      {products.length > 0 && (
        <nav aria-label="Filtrar produtos" className="flex flex-wrap gap-2">
          {(Object.keys(FILTERS) as Filter[]).map((k) => (
            <Link
              key={k}
              href={k === "todos" ? "/painel/produtos" : `/painel/produtos?f=${k}`}
              aria-current={filter === k ? "page" : undefined}
              className={`rounded-full border px-4 py-2 text-[14px] font-semibold ${
                filter === k ? "border-gold bg-gold/10 text-gold-hi" : "border-line-2 text-cream-2 hover:border-gold"
              }`}
            >
              {FILTERS[k]} <span className="tabular-nums text-mute">({count[k]})</span>
            </Link>
          ))}
        </nav>
      )}

      {products.length > 0 && shown.length === 0 && <p className="text-[15px] text-mute">Nenhum produto neste filtro.</p>}

      <ul className="flex flex-col gap-4">
        {shown.map((p) => {
          const badge = BADGE[stockLevel(p)];
          return (
            <li key={p.id} className={`${card} p-5 md:p-6 ${p.active ? "" : "opacity-70"}`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className="font-display text-[22px] font-semibold uppercase tracking-[0.02em]">{p.name}</h2>
                  <span className="font-display text-[22px] font-semibold text-gold tabular-nums">{fmtMoney(p.price_cents)}</span>
                  {badge && <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${badge.cls}`}>{badge.text}</span>}
                  {!p.active ? (
                    <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] font-semibold text-mute">Inativo</span>
                  ) : (
                    !p.show_on_site && <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] font-semibold text-mute">Fora do site</span>
                  )}
                </div>
                <StockButtons id={p.id} stock={p.stock} />
              </div>
              <ProductForm key={`${p.id}-${p.image_id}-${p.stock}`} product={p} categories={categories} />
              <div className="mt-4 flex justify-end border-t border-line pt-4">
                <DeleteProduct id={p.id} name={p.name} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
