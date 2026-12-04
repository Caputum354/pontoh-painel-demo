import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { getUser, hasAnyUser } from "@/lib/auth";
import { DEMO, DEMO_LOGINS } from "@/lib/demo";
import { SITE_HOME } from "@/lib/integration";
import LoginForm from "./LoginForm";

export const metadata: Metadata = { title: "Painel · Ponto.H", robots: { index: false } };

export default async function LoginPage() {
  if (await getUser()) redirect("/painel");
  const firstAccess = !(await hasAnyUser());

  return (
    <main className="flex min-h-[100svh] items-center justify-center px-5 py-16">
      <div className="w-full max-w-[400px]">
        <div className="mb-10 flex flex-col items-center gap-4 text-center">
          <Image src="/img/pontoh-logo-dourado.png" alt="Ponto.H Barbearia" width={88} height={88} priority />
          <p className="eyebrow">Área da equipe</p>
          <h1 className="headline text-4xl">{firstAccess ? "Criar conta Dev" : "Entrar no painel"}</h1>
          {firstAccess && (
            <p className="text-sm leading-relaxed text-mute">
              Primeiro acesso. A conta Dev vê e configura tudo. Depois, em Ajustes → Acessos, você cria a conta do Dono da barbearia e a de cada barbeiro.
            </p>
          )}
        </div>
        {DEMO && (
          <div className="mb-6 rounded-xl border border-gold/30 bg-gold/5 p-4 text-sm leading-relaxed">
            <p className="font-medium text-gold-hi">Demonstração com dados fictícios</p>
            <p className="mt-2 text-mute">
              Dono: <code className="text-cream">{DEMO_LOGINS.owner}</code> · Barbeiro: <code className="text-cream">{DEMO_LOGINS.barber}</code>
              <br />
              Senha: <code className="text-cream">{DEMO_LOGINS.password}</code>
            </p>
            <p className="mt-2 text-xs text-mute">Os dados voltam ao original a cada login.</p>
          </div>
        )}
        <LoginForm firstAccess={firstAccess} setupCodeRequired={Boolean(process.env.SETUP_CODE)} />
        <p className="mt-8 text-center text-sm text-mute">
          <a href={SITE_HOME} className="hover:text-gold-hi">
            ← Voltar ao site
          </a>
        </p>
      </div>
    </main>
  );
}
