"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/painel", label: "Agenda", owner: false },
  { href: "/painel/disponibilidade", label: "Disponibilidade", owner: false },
  { href: "/painel/resumo", label: "Resumo", owner: true },
  { href: "/painel/caixa", label: "Caixa", owner: true },
  { href: "/painel/clientes", label: "Clientes", owner: true },
  { href: "/painel/assinaturas", label: "Assinaturas", owner: true },
  { href: "/painel/produtos", label: "Produtos", owner: true },
  { href: "/painel/banner", label: "Banner do site", owner: true },
  { href: "/painel/ajustes", label: "Ajustes", owner: true },
  { href: "/painel/seguranca", label: "Segurança", owner: false },
];

export default function Nav({ isOwner }: { isOwner: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label="Painel" className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3 lg:pb-0">
      {ITEMS.filter((i) => isOwner || !i.owner).map((i) => {
        const active = i.href === "/painel" ? path === "/painel" || path.startsWith("/painel/novo") : path.startsWith(i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-xl px-4 py-2.5 text-[14px] font-semibold transition-colors ${
              active ? "bg-ink-3 text-gold-hi" : "text-cream-2 hover:bg-ink-2 hover:text-cream"
            }`}
          >
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
