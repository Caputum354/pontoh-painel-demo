-- Colunas que entraram com a importação do sistema antigo e com o login por e-mail.

-- Agendamento trazido do sistema antigo (evita importar duas vezes).
alter table appointments add column if not exists external_ref text;
create unique index if not exists appointments_external_ref on appointments (external_ref) where external_ref is not null;

-- Aniversário e de onde veio o aceite de mensagens no WhatsApp (site, painel, importação).
alter table clients add column if not exists birth_date date;
alter table clients add column if not exists optin_source text;

-- Login também pelo e-mail.
alter table users add column if not exists email text;
create unique index if not exists users_email_key on users (lower(email));
