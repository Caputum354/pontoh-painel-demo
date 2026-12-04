import sharp from "sharp";
import { q } from "./db";

const MAX_BYTES = 12 * 1024 * 1024; // arquivo enviado: até 12 MB

/** Converte qualquer imagem para WebP leve (até 1800 px de largura) e guarda no banco. Devolve o id. */
export async function storeImage(input: Buffer, source: "upload" | "ia"): Promise<number> {
  if (input.length > MAX_BYTES) throw new Error("Imagem muito grande (máx. 12 MB).");
  const img = sharp(input, { failOn: "error" }).rotate().resize({ width: 1800, withoutEnlargement: true });
  const { data, info } = await img.webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  const [row] = await q<{ id: number }>(
    "insert into media (mime, data, width, height, source) values ('image/webp', decode($1, 'base64'), $2, $3, $4) returning id",
    [data.toString("base64"), info.width, info.height, source],
  );
  return row.id;
}

export async function readImage(id: number): Promise<{ mime: string; data: Buffer } | null> {
  const [row] = await q<{ mime: string; b64: string }>("select mime, encode(data, 'base64') as b64 from media where id = $1", [id]);
  return row ? { mime: row.mime, data: Buffer.from(row.b64, "base64") } : null;
}
