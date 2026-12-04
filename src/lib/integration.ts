import { timingSafeEqual } from "node:crypto";
import { DEMO } from "./demo";

// Ligação entre o painel e o site de agendamento.
// O site chama a API do painel (servidor para servidor) mandando a chave INTEGRATION_KEY,
// e o painel avisa o site quando serviços ou barbeiros mudam, para ele se atualizar na hora.

export function hasValidKey(req: Request): boolean {
  if (DEMO) return false; // a demonstração não conversa com site nenhum
  const key = process.env.INTEGRATION_KEY;
  if (!key || key.length < 32) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(req.headers.get("x-integration-key") ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

export const unauthorized = () => Response.json({ error: "não autorizado" }, { status: 401 });

/** Pede ao site para refazer as páginas com serviços/equipe. Nunca derruba a ação do painel. */
export async function notifySite() {
  if (DEMO) return;
  const url = process.env.SITE_URL;
  const key = process.env.INTEGRATION_KEY;
  if (!url || !key) return;
  try {
    await fetch(`${url}/api/revalidar`, { method: "POST", headers: { "x-integration-key": key }, signal: AbortSignal.timeout(5000) });
  } catch (err) {
    console.error("não consegui avisar o site", err);
  }
}

/** Endereço público do site (botão "Ver site" do painel). */
export const SITE_HOME = process.env.SITE_URL || "https://pontoh-barbearia.vercel.app";
