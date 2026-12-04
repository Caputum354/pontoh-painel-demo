-- Mercado Pago (fase 2): Pix no agendamento do site com prazo, Pix dinâmico no balcão e devoluções.

-- Situação do pagamento online do horário (null = sem cobrança online, paga na barbearia).
--   pending  = aguardando o Pix até pay_deadline (o horário fica reservado)
--   paid     = pago (valor inteiro ou sinal)
--   expired  = não pagou no prazo; o horário foi cancelado e liberado
--   refunded = devolvido ao cliente
alter table appointments
  add column if not exists pay_status text check (pay_status in ('pending', 'paid', 'expired', 'refunded')),
  add column if not exists pay_deadline timestamptz,
  add column if not exists pay_amount_cents int check (pay_amount_cents is null or pay_amount_cents > 0),
  add column if not exists pay_token text unique;
create index if not exists appointments_pay_pending on appointments (pay_deadline) where pay_status = 'pending';

-- Cada cobrança Pix criada no Mercado Pago (site ou balcão).
create table if not exists mp_payments (
  id bigint primary key,                                    -- id do pagamento no Mercado Pago
  appointment_id int references appointments(id) on delete set null,
  kind text not null check (kind in ('site', 'balcao')),
  amount_cents int not null check (amount_cents > 0),        -- parte do serviço
  tip_cents int not null default 0 check (tip_cents >= 0),   -- gorjeta (só no balcão)
  discount_cents int,                                       -- desconto informado ao gerar (só no balcão)
  status text not null default 'pending',
  status_detail text,
  qr_code text,
  qr_base64 text,
  ticket_url text,
  expires_at timestamptz,
  refunded_cents int not null default 0,
  user_id int references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  checked_at timestamptz
);
create index if not exists mp_payments_appointment on mp_payments (appointment_id);
create index if not exists mp_payments_pending on mp_payments (status) where status in ('pending', 'in_process');

-- Lançamentos do caixa ligados ao Mercado Pago (evita lançar duas vezes o mesmo Pix ou devolução).
alter table payments add column if not exists mp_ref text;
create unique index if not exists payments_mp_ref on payments (mp_ref) where mp_ref is not null;

-- Nova categoria de saída: devolução ao cliente.
alter table payments drop constraint if exists payments_category_check;
alter table payments add constraint payments_category_check
  check (category in ('atendimento', 'gorjeta', 'produto', 'outro_entrada', 'despesa', 'retirada', 'reforco', 'devolucao'));
