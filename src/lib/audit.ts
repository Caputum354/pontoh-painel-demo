import { requestMeta } from "./auth";
import { q } from "./db";

/** Registro de quem fez o quê no painel (aparece para o dono em Segurança). Nunca derruba a ação principal. */
export async function audit(user: { id: number; name: string } | null, action: string, details?: string) {
  try {
    const { ip } = await requestMeta();
    await q("insert into audit_log (user_id, user_name, action, details, ip) values ($1, $2, $3, $4, $5)", [
      user?.id ?? null,
      user?.name ?? null,
      action,
      details?.slice(0, 300) ?? null,
      ip,
    ]);
  } catch (err) {
    console.error("audit falhou", err);
  }
}
