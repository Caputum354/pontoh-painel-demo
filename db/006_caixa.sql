-- Caixa: pagamentos de atendimentos, entradas/saídas avulsas, abertura/fechamento do dia e comissões.

alter table barbers add column if not exists commission_pct numeric(5,2) not null default 0
  check (commission_pct between 0 and 100);
alter table appointments add column if not exists discount_cents int not null default 0
  check (discount_cents >= 0);

create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists cash_sessions (
  id serial primary key,
  day date not null unique,
  opened_at timestamptz not null default now(),
  opened_by int references users(id) on delete set null,
  opening_cents int not null default 0 check (opening_cents >= 0),
  closed_at timestamptz,
  closed_by int references users(id) on delete set null,
  counted_cents int,
  note text
);

create table if not exists payments (
  id serial primary key,
  day date not null,
  kind text not null check (kind in ('entrada', 'saida')),
  category text not null check (category in ('atendimento', 'gorjeta', 'produto', 'outro_entrada', 'despesa', 'retirada', 'reforco')),
  method text not null check (method in ('pix', 'dinheiro', 'debito', 'credito', 'online')),
  amount_cents int not null check (amount_cents > 0),
  appointment_id int references appointments(id) on delete set null,
  barber_id int references barbers(id) on delete set null,
  description text,
  user_id int references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists payments_day on payments (day);
create index if not exists payments_appointment on payments (appointment_id);
