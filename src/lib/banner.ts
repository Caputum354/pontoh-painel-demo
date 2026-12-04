import { q } from "./db";

export type Banner = {
  active: boolean;
  title: string | null;
  subtitle: string | null;
  cta_label: string | null;
  cta_service: string | null;
  image_id: number | null;
  starts_on: string | null;
  ends_on: string | null;
};

export async function getBanner(): Promise<Banner> {
  const [b] = await q<Banner>(
    `select active, title, subtitle, cta_label, cta_service, image_id, starts_on::text as starts_on, ends_on::text as ends_on
     from site_banner where id = 1`,
  );
  return b ?? { active: false, title: null, subtitle: null, cta_label: null, cta_service: null, image_id: null, starts_on: null, ends_on: null };
}

/** O banner aparece no site só se estiver ligado, tiver conteúdo e estiver dentro do período. */
export function isLive(b: Banner, today: string) {
  return b.active && Boolean(b.image_id || b.title) && (!b.starts_on || b.starts_on <= today) && (!b.ends_on || b.ends_on >= today);
}
