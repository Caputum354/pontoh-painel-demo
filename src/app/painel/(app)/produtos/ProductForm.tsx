"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import type { Product } from "@/lib/products";
import type { FormState } from "../../actions";
import { btn, btnDanger, btnOutline } from "../../ui";
import { bumpStock, deleteProduct, saveProduct } from "./actions";

const field =
  "h-12 w-full rounded-xl border border-line-2 bg-ink px-3 text-[16px] text-cream placeholder:text-mute/60 focus:border-gold focus:outline-none";
const lbl = "mb-1.5 block text-[13px] font-semibold text-cream-2";
const check = "flex items-center gap-2 text-[15px] text-cream-2";
const money = (cents: number | null) => (cents === null ? "" : (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 }));

/** Reduz a foto no próprio navegador antes de enviar (fica leve e passa no limite da Vercel). */
async function shrink(file: File, max = 1200): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? file), "image/jpeg", 0.88));
  } catch {
    return file;
  }
}

function Msg({ s }: { s?: FormState }) {
  if (s?.error) return <p role="alert" className="text-[15px] text-red-300">{s.error}</p>;
  if (s?.ok) return <p role="status" className="text-[15px] font-semibold text-emerald-300">✓ {s.ok}</p>;
  return null;
}

/** Cadastro / edição de um produto, com foto própria. */
export function ProductForm({ product, categories }: { product?: Product; categories: string[] }) {
  const [state, action, pending] = useActionState(saveProduct, undefined);
  const [, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const listId = `cats-${product?.id ?? "novo"}`;

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Depois de salvar, a foto escolhida já está no servidor; um produto novo limpa o formulário.
  useEffect(() => {
    if (!state?.ok) return;
    setFile(null);
    setRemovePhoto(false);
    if (!product) formRef.current?.reset();
  }, [state, product]);

  const current = removePhoto ? null : preview ?? (product?.image_id ? `/api/painel/media/${product.image_id}` : null);

  return (
    <form
      ref={formRef}
      className="grid gap-5 sm:grid-cols-[200px_1fr]"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.delete("photo");
        if (file) fd.set("photo", new File([await shrink(file)], "produto.jpg", { type: "image/jpeg" }));
        if (removePhoto) fd.set("remove_photo", "on");
        start(() => action(fd));
      }}
    >
      {product && <input type="hidden" name="id" value={product.id} />}

      {/* Foto */}
      <div className="flex flex-col gap-2">
        <label className="group relative block aspect-square cursor-pointer overflow-hidden rounded-xl border border-line-2 bg-ink">
          {current ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={current} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="grid h-full place-items-center px-4 text-center text-[14px] text-mute">
              <span>
                <span aria-hidden="true" className="mb-2 block text-3xl">📷</span>Toque para colocar a foto
              </span>
            </span>
          )}
          <span className="absolute inset-x-0 bottom-0 bg-ink/80 py-2 text-center text-[13px] font-semibold text-gold-hi opacity-90 group-hover:opacity-100">
            {current ? "Trocar foto" : "Escolher foto"}
          </span>
          <input
            type="file"
            name="photo"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setRemovePhoto(false);
            }}
          />
        </label>
        {(file || (product?.image_id && !removePhoto)) && (
          <button
            type="button"
            className="text-[13px] font-semibold text-mute underline-offset-2 hover:text-red-300 hover:underline"
            onClick={() => {
              if (file) setFile(null);
              else setRemovePhoto(true);
            }}
          >
            {file ? "Cancelar foto nova" : "Tirar a foto"}
          </button>
        )}
        {removePhoto && <p className="text-[13px] text-gold">A foto sai quando você salvar.</p>}
      </div>

      {/* Dados */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-[1fr_200px]">
          <label>
            <span className={lbl}>Nome do produto</span>
            <input name="name" defaultValue={product?.name} required maxLength={80} className={field} placeholder="Ex.: Pomada modeladora" />
          </label>
          <label>
            <span className={lbl}>Categoria</span>
            <input name="category" defaultValue={product?.category ?? ""} maxLength={40} list={listId} className={field} placeholder="Ex.: Cabelo" />
            <datalist id={listId}>
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <label>
            <span className={lbl}>Preço de venda (R$)</span>
            <input name="price" inputMode="decimal" required defaultValue={money(product?.price_cents ?? null)} className={field} placeholder="45,00" />
          </label>
          <label>
            <span className={lbl}>Preço de custo (R$)</span>
            <input name="cost" inputMode="decimal" defaultValue={money(product?.cost_cents ?? null)} className={field} placeholder="opcional" />
          </label>
          <label>
            <span className={lbl}>Estoque atual</span>
            <input name="stock" type="number" step={1} defaultValue={product?.stock ?? ""} className={field} placeholder="não controla" />
          </label>
          <label>
            <span className={lbl}>Avisar quando chegar a</span>
            <input name="stock_min" type="number" min={0} step={1} defaultValue={product?.stock_min ?? ""} className={field} placeholder="opcional" />
          </label>
        </div>
        <label>
          <span className={lbl}>Descrição (aparece no site)</span>
          <textarea
            name="description"
            defaultValue={product?.description ?? ""}
            maxLength={400}
            rows={2}
            className="w-full rounded-xl border border-line-2 bg-ink px-3 py-2.5 text-[16px] text-cream placeholder:text-mute/60 focus:border-gold focus:outline-none"
            placeholder="Ex.: Fixação forte, efeito seco. 100 g."
          />
        </label>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <label className={check}>
            <input type="checkbox" name="show_on_site" defaultChecked={product?.show_on_site ?? true} className="h-5 w-5 accent-[#d4a84b]" /> Mostrar no site
          </label>
          {product && (
            <label className={check}>
              <input type="checkbox" name="active" defaultChecked={product.active} className="h-5 w-5 accent-[#d4a84b]" /> Ativo (desmarque se parou de vender)
            </label>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={`${btn} min-h-12 px-6 text-[13px]`} disabled={pending}>
            {pending ? "Salvando…" : product ? "Salvar" : "Cadastrar produto"}
          </button>
          <Msg s={state} />
        </div>
      </div>
    </form>
  );
}

/** +1 / −1 no estoque, sem abrir o formulário. */
export function StockButtons({ id, stock }: { id: number; stock: number | null }) {
  const [state, action, pending] = useActionState(bumpStock, undefined);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <button type="submit" name="delta" value="-1" disabled={pending || stock === null || stock <= 0} aria-label="Tirar 1 do estoque" className={`${btnOutline} h-10 w-10 px-0 text-lg`}>
        −
      </button>
      <span className="min-w-[72px] text-center text-[15px] font-semibold tabular-nums">{stock === null ? "—" : `${stock} un.`}</span>
      <button type="submit" name="delta" value="1" disabled={pending} aria-label="Pôr 1 no estoque" className={`${btnOutline} h-10 w-10 px-0 text-lg`}>
        +
      </button>
      {state?.error && <span role="alert" className="text-sm text-red-300">{state.error}</span>}
    </form>
  );
}

export function DeleteProduct({ id, name }: { id: number; name: string }) {
  const [state, action, pending] = useActionState(deleteProduct, undefined);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Excluir “${name}” de vez? A foto também é apagada. Isso não dá para desfazer.`)) e.preventDefault();
      }}
      className="flex items-center gap-3"
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className={btnDanger} disabled={pending}>
        {pending ? "…" : "Excluir"}
      </button>
      {state?.error && <span role="alert" className="text-sm text-red-300">{state.error}</span>}
    </form>
  );
}
