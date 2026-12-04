// Dados FICTÍCIOS para ver o painel funcionando: clientes, agendamentos (30 dias para trás e 7 para frente),
// folgas e acessos de demonstração. Só roda no banco de TESTES (branch "dev" do Neon).
//
// Uso (dentro de PainelPH):  node --env-file=.env.local db/demo-seed.mjs "<senha-dos-acessos-demo>"

import { randomBytes, scryptSync } from "node:crypto";
import { neon } from "@neondatabase/serverless";

const PRODUCTION_HOST = "ep-round-queen"; // banco principal: nunca recebe dados fictícios
const url = process.env.DATABASE_URL;
if (!url || url.includes(PRODUCTION_HOST)) {
  console.error("Recusado: este script só roda no banco de testes.");
  process.exit(1);
}
const password = process.argv[2];
if (!password || password.length < 10) {
  console.error("Informe a senha dos acessos de demonstração (mín. 10 caracteres).");
  process.exit(1);
}

const sql = neon(url);
const q = (text, params = []) => sql.query(text, params);

// Sorteio repetível (mesmo resultado a cada execução).
let seed = 20261202;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const hash = (pw) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${scryptSync(pw, salt, 32).toString("base64url")}`;
};

const tz = "America/Sao_Paulo";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
const addDays = (d, n) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const weekday = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
const pad = (n) => String(n).padStart(2, "0");
const ts = (d, min) => `${d}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00-03:00`;
const nowMin = (() => {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number);
  return h * 60 + m;
})();

// ---------- base ----------
const barbers = await q("select id, name from barbers where active order by sort, id");
const services = await q("select id, name, duration_min, price_cents from services where active");
const svc = (name) => services.find((s) => s.name === name);
const weekly = await q("select barber_id, weekday, works, start_min, end_min, break_start_min, break_end_min from weekly_hours");

// Combinações mais comuns numa barbearia (peso = chance).
const menu = [
  [["Corte"], 38],
  [["Corte", "Barba"], 20],
  [["Barba"], 10],
  [["Corte", "Sobrancelha"], 6],
  [["Pezinho"], 5],
  [["Barba terapia"], 4],
  [["Hidratação"], 3],
  [["Penteado"], 2],
  [["Limpeza de pele"], 3],
  [["Corte", "Pezinho"], 3],
  [["Luzes"], 2],
  [["Nevou"], 2],
  [["Progressiva"], 1],
  [["Botox"], 1],
].filter(([names]) => names.every(svc));
const totalWeight = menu.reduce((a, [, w]) => a + w, 0);
const pickCombo = () => {
  let r = rnd() * totalWeight;
  for (const [names, w] of menu) if ((r -= w) < 0) return names.map(svc);
  return menu[0][0].map(svc);
};

// ---------- clientes fictícios ----------
const firstNames = ["Lucas", "Mateus", "Gabriel", "Rafael", "Pedro", "João", "Thiago", "Bruno", "Felipe", "Diego", "Caio", "Vinícius", "André", "Rodrigo", "Marcelo", "Daniel", "Igor", "Leandro", "Henrique", "Samuel", "Renan", "Arthur", "Davi", "Enzo", "Wesley", "Kaio", "Murilo", "Otávio", "Jonas", "Ícaro"];
const lastNames = ["Silva", "Souza", "Oliveira", "Lima", "Costa", "Pereira", "Alves", "Rocha", "Medeiros", "Dantas", "Bezerra", "Freitas", "Cavalcanti", "Nunes", "Araújo"];
const clientIds = [];
for (let i = 0; i < 42; i++) {
  const name = `${firstNames[i % firstNames.length]} ${lastNames[(i * 7) % lastNames.length]}`;
  const phone = `55849000${String(100 + i).padStart(5, "0")}`; // faixa fictícia (84) 90000-0xxx
  const optin = rnd() < 0.62;
  const [row] = await q(
    `insert into clients (name, phone, whatsapp_optin, optin_at, created_at)
     values ($1, $2, $3, case when $3 then now() end, now() - make_interval(days => $4))
     on conflict (phone) do update set name = excluded.name returning id`,
    [name, phone, optin, Math.floor(rnd() * 60) + 30],
  );
  clientIds.push(row.id);
}
// Alguns clientes voltam sempre (mais peso no sorteio).
const regulars = clientIds.slice(0, 12);
const pickClient = () => (rnd() < 0.55 ? pick(regulars) : pick(clientIds));

// ---------- dias especiais ----------
const nextSat = (() => {
  for (let i = 1; i <= 7; i++) if (weekday(addDays(today, i)) === 6) return addDays(today, i);
})();
const specials = [
  [barbers[3]?.id, nextSat, false, null, null, "Viagem"],
  [barbers[0]?.id, addDays(today, 1), true, 600, 1020, "Entra às 10h, sai às 17h"],
  [barbers[1]?.id, addDays(today, -9), false, null, null, "Folga"],
].filter((s) => s[0]);
for (const s of specials) {
  await q(
    `insert into day_overrides (barber_id, day, works, start_min, end_min, note) values ($1, $2, $3, $4, $5, $6)
     on conflict (barber_id, day) do nothing`,
    s,
  );
}
const overrides = await q("select barber_id, day::text as day, works, start_min, end_min from day_overrides");

// ---------- agendamentos ----------
const existing = await q(
  `select barber_id, (starts_at at time zone '${tz}')::date::text as day,
          (extract(hour from starts_at at time zone '${tz}') * 60 + extract(minute from starts_at at time zone '${tz}'))::int s,
          (extract(hour from ends_at at time zone '${tz}') * 60 + extract(minute from ends_at at time zone '${tz}'))::int e
   from appointments where status in ('marcado', 'concluido')`,
);
const rows = [];
for (let off = -30; off <= 7; off++) {
  const day = addDays(today, off);
  for (const b of barbers) {
    const o = overrides.find((x) => x.barber_id === b.id && x.day === day);
    const w = weekly.find((x) => x.barber_id === b.id && x.weekday === weekday(day));
    const works = o ? o.works : w?.works;
    if (!works) continue;
    const start = o?.start_min ?? w.start_min;
    const end = o?.end_min ?? w.end_min;
    const busy = existing.filter((x) => x.barber_id === b.id && x.day === day);
    // Movimento: sábado cheio, segunda mais calma, futuro vai enchendo aos poucos.
    let fill = off < 0 ? 0.62 : off === 0 ? 0.58 : Math.max(0.12, 0.5 - off * 0.05);
    if (weekday(day) === 6) fill += 0.15;
    if (weekday(day) === 1) fill -= 0.12;
    let t = start;
    while (t < end) {
      if (rnd() < fill) {
        const combo = pickCombo();
        const dur = combo.reduce((a, s) => a + s.duration_min, 0);
        if (t + dur > end) break;
        if (!busy.some((x) => t < x.e && t + dur > x.s)) {
          const past = off < 0 || (off === 0 && t + dur <= nowMin);
          const r = rnd();
          const status = past ? (r < 0.06 ? "faltou" : r < 0.11 ? "cancelado" : "marcado") : r < 0.04 ? "cancelado" : "marcado";
          rows.push({
            barber: b.id,
            client: pickClient(),
            service: combo[0].id,
            name: combo.map((s) => s.name).join(" + "),
            price: combo.reduce((a, s) => a + s.price_cents, 0),
            starts: ts(day, t),
            ends: ts(day, t + dur),
            status,
            source: rnd() < 0.68 ? "site" : "painel",
          });
        }
        t += dur;
      } else {
        t += 15;
      }
    }
  }
}
for (let i = 0; i < rows.length; i += 300) {
  const part = rows.slice(i, i + 300);
  await q(
    `insert into appointments (barber_id, client_id, service_id, service_name, price_cents, starts_at, ends_at, status, source, created_at)
     select b, c, s, n, p, st::timestamptz, en::timestamptz, stt, src, st::timestamptz - interval '2 days'
     from unnest($1::int[], $2::int[], $3::int[], $4::text[], $5::int[], $6::text[], $7::text[], $8::text[], $9::text[])
       as x(b, c, s, n, p, st, en, stt, src)`,
    [
      part.map((r) => r.barber),
      part.map((r) => r.client),
      part.map((r) => r.service),
      part.map((r) => r.name),
      part.map((r) => r.price),
      part.map((r) => r.starts),
      part.map((r) => r.ends),
      part.map((r) => r.status),
      part.map((r) => r.source),
    ],
  );
}

// ---------- acessos de demonstração ----------
const pwHash = hash(password);
const slug = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, ".");
const accounts = [{ name: "Dono Demo", role: "owner", barber: null }, ...barbers.map((b) => ({ name: b.name, role: "barber", barber: b.id }))];
for (const a of accounts) {
  await q(
    `insert into users (login, name, password_hash, role, barber_id, email) values ($1, $2, $3, $4, $5, $6)
     on conflict (login) do update set password_hash = excluded.password_hash`,
    [a.name.toLowerCase(), a.name, pwHash, a.role, a.barber, `${slug(a.name)}@exemplo.com`],
  );
}

// Um pouco de histórico no registro de atividade.
const [owner] = await q("select id, name from users where login = 'dono demo'");
for (const [action, details, daysAgo] of [
  ["Criou acesso Barbeiro", "paulo", 20],
  ["Alterou serviço", "Corte · 30 min · R$ 40.00", 12],
  ["Marcou folga", `barbeiro #${barbers[3]?.id} · ${nextSat.split("-").reverse().join("/")}`, 3],
]) {
  await q("insert into audit_log (user_id, user_name, action, details, ip, at) values ($1, $2, $3, $4, '177.0.0.1', now() - make_interval(days => $5))", [
    owner.id,
    owner.name,
    action,
    details,
    daysAgo,
  ]);
}

const byStatus = rows.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
console.log(`OK: ${clientIds.length} clientes, ${rows.length} agendamentos`, byStatus, `· acessos: ${accounts.map((a) => a.name).join(", ")}`);
