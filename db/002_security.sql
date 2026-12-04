-- Segurança do painel: sessões no servidor, limite de tentativas, registro de atividade e 2FA.

create table if not exists sessions (
  id text primary key,                      -- sha256 do token do cookie (o token em si nunca é guardado)
  user_id int not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  expires_at timestamptz not null,
  ip text,
  user_agent text
);
create index if not exists sessions_user on sessions (user_id);

create table if not exists login_attempts (
  id bigserial primary key,
  login text not null,
  ip text,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_login on login_attempts (login, at);
create index if not exists login_attempts_ip on login_attempts (ip, at);

create table if not exists audit_log (
  id bigserial primary key,
  user_id int references users(id) on delete set null,
  user_name text,
  action text not null,
  details text,
  ip text,
  at timestamptz not null default now()
);
create index if not exists audit_log_at on audit_log (at desc);

alter table users
  add column if not exists totp_secret text,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists recovery_codes text[] not null default '{}',
  add column if not exists last_totp_step bigint;
