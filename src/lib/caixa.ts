import { q } from "./db";

// ---------- formas e categorias ----------

export const METHODS = ["pix", "dinheiro", "debito", "credito"] as const;
export type Method = (typeof METHODS)[number] | "online";
export const METHOD_LABEL: Record<Method, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  debito: "Débito",
  credito: "Crédito",
  online: "Online (site)",
};

export type Category = "atendimento" | "gorjeta" | "produto" | "outro_entrada" | "despesa" | "retirada" | "reforco" | "devolucao" | "assinatura";
export const CATEGORY_LABEL: Record<Category, string> = {
  atendimento: "Atendimento",
  gorjeta: "Gorjeta",
  produto: "Venda de produto",
  outro_entrada: "Outra entrada",
  despesa: "Despesa",
  retirada: "Retirada do caixa",
  reforco: "Reforço de troco",
  devolucao: "Devolução ao cliente",
  assinatura: "Mensalidade de assinatura",
};

/** "45" · "45,50" · "R$ 1.234,56" → centavos (null se inválido). */
export function parseMoney(raw: unknown): number | null {
  const clean = String(raw ?? "").replace(/[^\d,.]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  if (!clean) return null;
  const v = Number(clean);
  return Number.isFinite(v) && v >= 0 && v < 1_000_000 ? Math.round(v * 100) : null;
}

// ---------- Pix (QR Code "copia e cola", padrão do Banco Central) ----------

export type PixKeyType = "cpf_cnpj" | "celular" | "email" | "aleatoria";
export type PixConfig = { keyType: PixKeyType; key: string; name: string; city: string };

export async function getPixConfig(): Promise<PixConfig | null> {
  const [row] = await q<{ value: PixConfig }>("select value from settings where key = 'pix'");
  return row?.value?.key ? row.value : null;
}

/** Deixa a chave no formato que o Pix exige. Retorna null se não parecer válida. */
export function normalizePixKey(type: PixKeyType, raw: string): string | null {
  const v = raw.trim();
  if (type === "cpf_cnpj") {
    const d = v.replace(/\D/g, "");
    return d.length === 11 || d.length === 14 ? d : null;
  }
  if (type === "celular") {
    let d = v.replace(/\D/g, "");
    if (d.length === 10 || d.length === 11) d = `55${d}`;
    return /^55\d{10,11}$/.test(d) ? `+${d}` : null;
  }
  if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v.toLowerCase() : null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : null;
}

const plain = (s: string, max: number) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^A-Za-z0-9 .\-]/g, "").toUpperCase().trim().slice(0, max);

function field(id: string, value: string) {
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

function crc16(payload: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(payload, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Código Pix com valor (estático): o cliente lê o QR ou cola o código no app do banco. */
export function pixPayload(cfg: PixConfig, cents: number, txid: string): string {
  const body =
    field("00", "01") +
    field("26", field("00", "br.gov.bcb.pix") + field("01", cfg.key)) +
    field("52", "0000") +
    field("53", "986") +
    (cents > 0 ? field("54", (cents / 100).toFixed(2)) : "") +
    field("58", "BR") +
    field("59", plain(cfg.name, 25) || "PONTO H BARBEARIA") +
    field("60", plain(cfg.city, 15) || "BRASIL") +
    field("62", field("05", txid.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***")) +
    "6304";
  return body + crc16(body);
}

// ---------- quanto já foi pago ----------

export type PaidInfo = { paid: number; tip: number; methods: Method[] };

export async function paidByAppointment(ids: number[]): Promise<Map<number, PaidInfo>> {
  if (!ids.length) return new Map();
  const rows = await q<{ appointment_id: number; paid: number; tip: number; methods: Method[] }>(
    `select appointment_id,
            greatest(0, coalesce(sum(amount_cents) filter (where category = 'atendimento'), 0)
                        - coalesce(sum(amount_cents) filter (where category = 'devolucao'), 0))::int as paid,
            coalesce(sum(amount_cents) filter (where category = 'gorjeta'), 0)::int as tip,
            array_agg(distinct method) filter (where kind = 'entrada') as methods
     from payments where appointment_id = any($1::int[]) group by appointment_id`,
    [ids],
  );
  return new Map(rows.map((r) => [r.appointment_id, { paid: r.paid, tip: r.tip, methods: r.methods ?? [] }]));
}
