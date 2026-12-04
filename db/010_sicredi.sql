-- Pix automático também pelo Sicredi (API Pix do Banco Central). As cobranças continuam na tabela mp_payments,
-- agora com o banco/intermediador de cada uma; o painel escolhe qual usar em Ajustes.

alter table mp_payments add column if not exists provider text not null default 'mercadopago';
alter table mp_payments drop constraint if exists mp_payments_provider_check;
alter table mp_payments add constraint mp_payments_provider_check check (provider in ('mercadopago', 'sicredi'));
-- Identificador do Pix recebido (endToEndId); o Sicredi exige para devolver.
alter table mp_payments add column if not exists e2eid text;

-- Número das cobranças do Sicredi (o txid sai dele). Começa bem acima dos números do Mercado Pago para nunca colidir.
create sequence if not exists pix_charge_seq start with 8000000000000000;
