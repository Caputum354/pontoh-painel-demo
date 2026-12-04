import type { NextConfig } from "next";

const PROD = process.env.NODE_ENV === "production";

// Regras que o navegador aplica: só carrega scripts/estilos/imagens do próprio painel,
// não deixa outro site abrir o painel dentro de um quadro, força HTTPS e não aparece no Google.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  ...(PROD
    ? [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        {
          key: "Content-Security-Policy",
          value: [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self'",
            "connect-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
            "upgrade-insecure-requests",
          ].join("; "),
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  // Permite um segundo servidor de desenvolvimento com pasta própria (NEXT_DIST_DIR=.next-mp).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // Imagens do banner chegam já reduzidas pelo navegador; 4 MB é a margem (a Vercel aceita até ~4,5 MB por envio).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  images: { formats: ["image/avif", "image/webp"] },
  // Demonstração: Postgres em memória (PGlite) carregado direto do node_modules,
  // com os arquivos .sql do esquema e os binários do PGlite junto do servidor.
  serverExternalPackages: ["@electric-sql/pglite"],
  outputFileTracingIncludes: {
    "/**": ["./db/*.sql", "./node_modules/@electric-sql/pglite/dist/**/*"],
  },
  async redirects() {
    return [{ source: "/", destination: "/painel", permanent: false }];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/painel/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
