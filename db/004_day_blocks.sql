-- Bloqueios avulsos de um dia (ex.: fechar 15:00–16:00 só na sexta). Minutos desde 00:00; 1440 = meia-noite.
create table if not exists day_blocks (
  id serial primary key,
  barber_id int not null references barbers(id) on delete cascade,
  day date not null,
  start_min int not null,
  end_min int not null,
  check (start_min >= 0 and end_min <= 1440 and end_min > start_min)
);
create index if not exists day_blocks_barber_day on day_blocks (barber_id, day);
