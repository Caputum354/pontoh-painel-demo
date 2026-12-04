import { requireOwner } from "@/lib/auth";
import { getBanner, isLive } from "@/lib/banner";
import { listBarbers, listServices } from "@/lib/data";
import { getAiCreds } from "@/lib/imagegen";
import { todayLocal } from "@/lib/time";
import { pageTitle } from "../../ui";
import BannerEditor from "./BannerEditor";

// A geração de imagem (visão + texto + imagem) pode levar até ~1 min.
export const maxDuration = 120;

export default async function BannerPage() {
  await requireOwner();
  const [banner, services, barbers, aiCreds] = await Promise.all([
    getBanner(),
    listServices({ activeOnly: true }),
    listBarbers({ activeOnly: true }),
    getAiCreds(),
  ]);
  // Fotos do site para usar de referência na IA: barbeiros primeiro, depois equipe e serviços.
  const refs = [
    ...barbers.filter((b) => b.img).map((b) => ({ src: b.img!, label: b.name, group: "Barbeiros" })),
    { src: "/img/foto-da-equipe.jpg", label: "Equipe", group: "Barbearia" },
    ...services.filter((s) => s.img).map((s) => ({ src: s.img!, label: s.name, group: "Serviços" })),
  ];
  const live = isLive(banner, todayLocal());

  return (
    <div className="max-w-[1192px]">
      <h1 className={pageTitle}>Banner do site</h1>
      <p className="mb-6 mt-1 text-sm text-mute">
        Aparece no site logo abaixo da faixa que corre, para divulgar uma promoção.{" "}
        {live ? <span className="font-semibold text-emerald-300">● No ar agora</span> : <span className="font-semibold text-mute">○ Fora do ar</span>}
      </p>
      <BannerEditor
        initial={{
          active: banner.active,
          title: banner.title ?? "",
          subtitle: banner.subtitle ?? "",
          ctaLabel: banner.cta_label ?? "",
          ctaService: banner.cta_service ?? "",
          imageId: banner.image_id,
          startsOn: banner.starts_on ?? "",
          endsOn: banner.ends_on ?? "",
        }}
        services={services.map((s) => s.name)}
        hasImageKey={Boolean(aiCreds)}
        refs={refs}
      />
    </div>
  );
}
