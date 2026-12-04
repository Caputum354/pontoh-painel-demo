-- Produtos da barbearia (pomadas, óleos, shampoos…): cadastro com foto, preço e estoque.
-- Aparecem no site da agenda (vitrine) quando "No site" está marcado.

create table if not exists products (
  id serial primary key,
  name text not null check (length(name) between 1 and 80),
  category text check (category is null or length(category) <= 40),
  description text check (description is null or length(description) <= 400),
  price_cents int not null check (price_cents >= 0),
  cost_cents int check (cost_cents is null or cost_cents >= 0),   -- preço de custo (só o dono vê)
  stock int,                                                      -- quantidade em estoque (null = não controla)
  stock_min int check (stock_min is null or stock_min >= 0),      -- avisa quando chegar nesse número
  image_id int references media(id) on delete set null,           -- foto do produto
  show_on_site boolean not null default true,
  active boolean not null default true,
  sort int not null default 0,
  external_ref text unique,                                       -- id no sistema antigo (importação)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_site on products (sort, id) where active and show_on_site;
