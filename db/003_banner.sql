-- Banner de promoção do site e imagens guardadas no banco (banner e fotos de produtos).

create table if not exists media (
  id serial primary key,
  mime text not null,
  data bytea not null,
  width integer,
  height integer,
  source text not null default 'upload',
  created_at timestamptz not null default now()
);

create table if not exists site_banner (
  id integer primary key default 1 check (id = 1),
  active boolean not null default false,
  title text,
  subtitle text,
  cta_label text,
  cta_service text,
  image_id integer references media (id) on delete set null,
  starts_on date,
  ends_on date,
  updated_at timestamptz not null default now()
);
