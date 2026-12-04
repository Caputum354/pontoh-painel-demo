-- Horário de funcionamento da barbearia por dia da semana (0 = domingo). Minutos desde 00:00; 1440 = meia-noite.
create table if not exists shop_hours (
  weekday smallint primary key check (weekday between 0 and 6),
  open boolean not null default true,
  open_min int not null,
  close_min int not null,
  check (close_min > open_min and close_min <= 1440)
);
insert into shop_hours (weekday, open, open_min, close_min) values
  (0, true, 540, 900), (1, true, 540, 1200), (2, true, 540, 1200), (3, true, 540, 1200),
  (4, true, 540, 1200), (5, true, 540, 1200), (6, true, 540, 1080)
on conflict (weekday) do nothing;
