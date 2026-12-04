import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { DEMO } from "./demo";

// Conexão HTTP com o Postgres do Neon. Só roda no servidor.
// Na demonstração (DEMO_MODE=1) não existe conexão nenhuma: tudo vai para o banco em memória de demo-db.ts.
let client: NeonQueryFunction<false, false> | null = null;

export const hasDb = DEMO || Boolean(process.env.DATABASE_URL);

function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL não configurada (veja .env.example).");
  client ??= neon(process.env.DATABASE_URL);
  return client;
}

/** Consulta com parâmetros $1, $2… */
export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (DEMO) {
    const { demoDb } = await import("./demo-db");
    return (await (await demoDb()).query(text, params)).rows as T[];
  }
  return (await db().query(text, params)) as T[];
}

/** Nome da regra do banco que recusou (ex.: users_email_key). */
export function pgConstraint(err: unknown): string | undefined {
  return typeof err === "object" && err && "constraint" in err ? String((err as { constraint: unknown }).constraint) : undefined;
}

/** Código de erro do Postgres (ex.: 23P01 = horário sobreposto, 23505 = duplicado). */
export function pgCode(err: unknown): string | undefined {
  return typeof err === "object" && err && "code" in err ? String((err as { code: unknown }).code) : undefined;
}
