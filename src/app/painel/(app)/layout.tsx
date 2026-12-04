import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { isAdmin, requireUser, ROLE_LABEL } from "@/lib/auth";
import { SITE_HOME } from "@/lib/integration";
import { logout } from "../actions";
import Nav from "./Nav";

export const metadata: Metadata = { title: "Painel · Ponto.H", robots: { index: false } };

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser({ allowNo2fa: true });
  const isOwner = isAdmin(user);

  return (
    <div className="min-h-[100svh] lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 z-30 border-b border-line bg-ink/95 backdrop-blur lg:h-[100svh] lg:border-b-0 lg:border-r">
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-3 px-5 py-4 lg:py-6">
            <Link href="/painel" className="flex items-center gap-3">
              <Image src="/img/pontoh-logo-dourado.png" alt="" width={36} height={36} />
              <span className="font-display text-lg font-semibold uppercase tracking-[0.06em]">Painel</span>
            </Link>
            <div className="flex items-center gap-5 text-xs font-semibold uppercase tracking-[0.14em] text-mute lg:hidden">
              <a href={SITE_HOME} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center hover:text-gold-hi">
                Ver site
              </a>
              <form action={logout}>
                <button className="min-h-11 uppercase tracking-[0.14em] hover:text-gold-hi">Sair</button>
              </form>
            </div>
          </div>
          <Nav isOwner={isOwner} />
          <div className="mt-auto hidden border-t border-line px-5 py-5 lg:block">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="text-xs text-mute">{ROLE_LABEL[user.role]}</p>
            <div className="mt-4 flex items-center gap-4 text-xs font-semibold uppercase tracking-[0.14em] text-mute">
              <a href={SITE_HOME} target="_blank" rel="noopener" className="hover:text-gold-hi">
                Ver site
              </a>
              <form action={logout}>
                <button className="uppercase tracking-[0.14em] hover:text-gold-hi">Sair</button>
              </form>
            </div>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 lg:px-8 lg:py-10">{children}</main>
    </div>
  );
}
