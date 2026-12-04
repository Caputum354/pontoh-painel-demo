-- Assinaturas (Clube Ponto.H), como no sistema antigo: planos mensais com serviços incluídos,
-- assinantes com dia de vencimento e mensalidades recebidas à mão (Pix, dinheiro, cartão).

create table if not exists plans (
  id serial primary key,
  name text not null check (length(name) between 1 and 60),
  description text check (description is null or length(description) <= 300),
  price_cents int not null check (price_cents > 0),
  active boolean not null default true,         -- aceita novos assinantes
  show_on_site boolean not null default true,   -- aparece no Clube do site
  sort int not null default 0,
  external_ref text unique,                     -- id no sistema antigo
  created_at timestamptz not null default now()
);

-- Serviços incluídos por mês (ex.: 4 cortes).
create table if not exists plan_items (
  plan_id int not null references plans(id) on delete cascade,
  service_id int not null references services(id) on delete cascade,
  qty int not null check (qty between 1 and 99),
  primary key (plan_id, service_id)
);

create table if not exists subscriptions (
  id serial primary key,
  client_id int not null references clients(id),
  plan_id int not null references plans(id),
  price_cents int not null check (price_cents > 0),   -- mensalidade deste assinante (pode ter preço combinado)
  due_day int not null check (due_day between 1 and 31),
  started_on date not null,
  status text not null default 'ativa' check (status in ('ativa', 'pausada', 'cancelada')),
  ended_on date,
  notes text check (notes is null or length(notes) <= 300),
  external_ref text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_client on subscriptions (client_id) where status = 'ativa';

-- Uma mensalidade por assinante por vencimento.
create table if not exists subscription_charges (
  id serial primary key,
  subscription_id int not null references subscriptions(id) on delete cascade,
  due_on date not null,
  amount_cents int not null check (amount_cents > 0),
  paid_at timestamptz,
  method text check (method is null or method in ('pix', 'dinheiro', 'debito', 'credito', 'online')),
  payment_id int references payments(id) on delete set null,   -- lançamento no Caixa
  note text,
  unique (subscription_id, due_on)
);
create index if not exists subscription_charges_due on subscription_charges (due_on);

-- Atendimento usado da assinatura (não é cobrado na hora).
alter table appointments add column if not exists subscription_id int references subscriptions(id) on delete set null;
create index if not exists appointments_subscription on appointments (subscription_id) where subscription_id is not null;

-- Mensalidade entra no Caixa com categoria própria.
alter table payments drop constraint if exists payments_category_check;
alter table payments add constraint payments_category_check
  check (category in ('atendimento', 'gorjeta', 'produto', 'outro_entrada', 'despesa', 'retirada', 'reforco', 'devolucao', 'assinatura'));
