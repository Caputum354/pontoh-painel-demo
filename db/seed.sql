-- Dados iniciais, tirados do site.
insert into barbers (name, img, sort) values
  ('Paulo', '/img/pontoh-barbeiro-paulo.webp', 1),
  ('Gustavo', '/img/pontoh-barbeiro-gustavo.webp', 2),
  ('Eduardo Guedes', '/img/pontoh-barbeiro-eduardo-guedes.webp', 3),
  ('Eduardo Bezerra', '/img/pontoh-barbeiro-eduardo-bezerra.webp', 4);

insert into services (name, category, duration_min, price_cents, img, show_duration, sort) values
  ('Corte', 'servico', 30, 4000, '/img/pontoh-corte.webp', true, 1),
  ('Barba', 'servico', 30, 3000, '/img/pontoh-barba.webp', true, 2),
  ('Barba terapia', 'servico', 30, 4000, '/img/pontoh-barba-terapia.webp', true, 3),
  ('Sobrancelha', 'servico', 5, 1000, '/img/pontoh-sobrancelha.webp', true, 4),
  ('Penteado', 'servico', 20, 3000, '/img/pontoh-penteado.webp', true, 5),
  ('Pezinho', 'servico', 15, 2000, '/img/pontoh-pezinho.webp', true, 6),
  ('Hidratação', 'servico', 30, 3000, '/img/pontoh-hidratacao.webp', true, 7),
  ('Limpeza de pele', 'servico', 20, 3000, '/img/pontoh-limpeza-de-pele.webp', true, 8),
  -- Duração das químicas ainda não definida: 60 min reservados, sem mostrar no site.
  ('Progressiva', 'quimica', 60, 7000, '/img/pontoh-progressiva.webp', false, 9),
  ('Botox', 'quimica', 60, 5000, '/img/pontoh-botox.webp', false, 10),
  ('Luzes', 'quimica', 60, 8000, '/img/pontoh-luzes.webp', false, 11),
  ('Nevou', 'quimica', 60, 10000, '/img/pontoh-nevou.webp', false, 13),
  ('Alisante', 'quimica', 60, 3000, '/img/pontoh-alisante.webp', false, 12);

-- Semana padrão = horário da loja (seg–sex 9h–20h, sáb 9h–18h, dom 9h–15h).
insert into weekly_hours (barber_id, weekday, works, start_min, end_min)
select b.id, d.weekday, true, 540, d.end_min
from barbers b
cross join (values (0, 900), (1, 1200), (2, 1200), (3, 1200), (4, 1200), (5, 1200), (6, 1080)) as d(weekday, end_min);
