-- Esquema do banco da Ponto.H (Postgres / Neon).
-- Horas do dia em minutos desde meia-noite (540 = 9h). Dinheiro em centavos.

create extension if not exists btree_gist;

create table barbers (
  id serial primary key,
  name text not null,
  img text,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table services (
  id serial primary key,
  name text not null,
  category text not null default 'servico' check (category in ('servico', 'quimica')),
  duration_min int not null check (duration_min between 5 and 480),
  price_cents int not null check (price_cents >= 0),
  img text,
  show_duration boolean not null default true,
  active boolean not null default true,
  sort int not null default 0
);

create table users (
  id serial primary key,
  login text not null unique,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('owner', 'barber')),
  barber_id int references barbers(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Semana padrão de cada barbeiro.
create table weekly_hours (
  barber_id int not null references barbers(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  works boolean not null default true,
  start_min int not null,
  end_min int not null,
  break_start_min int,
  break_end_min int,
  primary key (barber_id, weekday),
  check (end_min > start_min)
);

-- Exceções de um dia específico (folga, horário diferente).
create table day_overrides (
  barber_id int not null references barbers(id) on delete cascade,
  day date not null,
  works boolean not null,
  start_min int,
  end_min int,
  break_start_min int,
  break_end_min int,
  note text,
  primary key (barber_id, day)
);

create table clients (
  id serial primary key,
  name text not null,
  phone text not null unique,
  whatsapp_optin boolean not null default false,
  optin_at timestamptz,
  notes text,
  created_at timestamptz not null default now()
);

create table appointments (
  id serial primary key,
  barber_id int not null references barbers(id),
  client_id int not null references clients(id),
  service_id int references services(id) on delete set null,
  service_name text not null,
  price_cents int not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'marcado' check (status in ('marcado', 'concluido', 'cancelado', 'faltou')),
  source text not null default 'site' check (source in ('site', 'painel')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  -- O mesmo barbeiro nunca tem dois horários sobrepostos.
  constraint no_overlap exclude using gist (barber_id with =, tstzrange(starts_at, ends_at) with &&)
    where (status in ('marcado', 'concluido'))
);
create index appointments_starts_at on appointments (starts_at);
create index appointments_client on appointments (client_id);
