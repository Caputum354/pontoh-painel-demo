import type { Metadata, Viewport } from "next";
import { Archivo, Oswald, Playfair_Display } from "next/font/google";
import "./globals.css";
import LangSwitch from "./LangSwitch";

const oswald = Oswald({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-oswald" });
const archivo = Archivo({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-archivo" });
const playfair = Playfair_Display({
  subsets: ["latin"],
  weight: ["600", "700"],
  style: ["normal", "italic"],
  variable: "--font-playfair",
});

export const metadata: Metadata = {
  title: "Painel · Ponto.H",
  icons: { icon: "/img/pontoh-logo-dourado.png" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#0B0A08" };

// Botão PT/EN só onde LANG_SWITCH=1 (painel de demonstração). Em inglês, a tela fica escondida
// até a primeira tradução (no máximo 2 s) para não piscar em português.
const LANG_SWITCH = process.env.LANG_SWITCH === "1";
const LANG_BOOT = `try{if(localStorage.getItem("ph_lang")==="en"){var d=document.documentElement;d.lang="en";d.classList.add("tr-wait");setTimeout(function(){d.classList.remove("tr-wait")},2000)}}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${oswald.variable} ${archivo.variable} ${playfair.variable}`} suppressHydrationWarning>
      {LANG_SWITCH && (
        <head>
          <style>{"html.tr-wait body{opacity:0}"}</style>
          <script dangerouslySetInnerHTML={{ __html: LANG_BOOT }} />
        </head>
      )}
      <body className="grain bg-ink text-cream">
        {children}
        {LANG_SWITCH && <LangSwitch />}
      </body>
    </html>
  );
}
