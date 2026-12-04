import { listBarbers, listServices } from "@/lib/data";
import { hasValidKey, unauthorized } from "@/lib/integration";
import { getShopWeek } from "@/lib/shop";
import { getBanner, isLive } from "@/lib/banner";
import { publicPaymentInfo } from "@/lib/mercadopago";
import { listSiteProducts } from "@/lib/products";
import { listSitePlans } from "@/lib/subscriptions";
import { todayLocal } from "@/lib/time";

// GET /api/site/catalogo → serviços e barbeiros ativos, para o site montar as páginas.
export async function GET(req: Request) {
  if (!hasValidKey(req)) return unauthorized();
  const [services, barbers, week, banner, payment, products, plans] = await Promise.all([
    listServices({ activeOnly: true }),
    listBarbers({ activeOnly: true }),
    getShopWeek(),
    getBanner(),
    publicPaymentInfo().catch(() => null),
    listSiteProducts(),
    listSitePlans(),
  ]);
  return Response.json(
    {
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        duration: s.duration_min,
        showDuration: s.show_duration,
        price: s.price_cents,
        img: s.img,
      })),
      barbers: barbers.map((b) => ({ id: b.id, name: b.name, img: b.img })),
      banner: isLive(banner, todayLocal())
        ? { title: banner.title, subtitle: banner.subtitle, ctaLabel: banner.cta_label, ctaService: banner.cta_service, imageId: banner.image_id, endsOn: banner.ends_on }
        : null,
      // Vitrine de produtos (foto via /api/site/product-image).
      products,
      // Planos do Clube (assinaturas).
      plans,
      // Regra do Pix no agendamento (null = paga na barbearia).
      payment,
      hours: week.map((w) => ({ weekday: w.weekday, open: w.open, openMin: w.open_min, closeMin: w.close_min })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
