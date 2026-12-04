// Modo demonstração (DEMO_MODE=1): o painel não se conecta a nenhum banco de verdade.
// Os dados ficam num Postgres em memória (PGlite) com informações fictícias, recriadas a cada login.
// Nada de credenciais, contas ou serviços externos pode ser alterado.

export const DEMO = process.env.DEMO_MODE === "1";

/** Acessos públicos da demonstração (só existem no banco em memória). */
export const DEMO_LOGINS = {
  owner: "demo",
  barber: "rafael",
  password: "pontoh-demo",
};

export const DEMO_BLOCKED = "Na demonstração, contas, senhas e chaves de serviços externos não podem ser alteradas.";
