import { randomBytes, scryptSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite, types } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { DEMO_LOGINS } from "./demo";

// Banco da DEMONSTRAÇÃO: Postgres inteiro em memória (PGlite), dentro do próprio servidor.
// Nenhuma conexão com banco externo. Criado com o esquema de db/*.sql + dados fictícios,
// e recriado do zero a cada login (resetDemo).

// Mesmos formatos que o driver do Neon devolve (bigint e count como texto, data no fuso local, bytea como Buffer).
const parsers = {
  [types.INT8]: (v: string) => v,
  [types.DATE]: (v: string) => new Date(`${v}T00:00:00`),
  [types.TIMESTAMP]: (v: string) => new Date(v.replace(" ", "T")),
  [types.BYTEA]: (v: string | Uint8Array) =>
    typeof v === "string" ? Buffer.from(v.startsWith("\\x") ? v.slice(2) : v, "hex") : Buffer.from(v),
};

type Run = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const g = globalThis as unknown as {
  __phDemoDb?: Promise<PGlite>;
  __phDemoStartedAt?: number;
  __phDemoSpare?: { day: string; db: Promise<PGlite> };
};

const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

async function build(): Promise<PGlite> {
  // Memória enxuta: a demonstração tem poucos dados e às vezes mantém duas cópias ao mesmo tempo (atual + reserva).
  const db = new PGlite({
    extensions: { btree_gist },
    parsers,
    postgresqlconf: ["shared_buffers=8MB", "temp_buffers=1MB", "work_mem=1MB", "maintenance_work_mem=2MB"],
  });
  await db.waitReady;
  const dir = path.join(process.cwd(), "db");
  const files = ["schema.sql", "seed.sql", ...readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort()];
  for (const f of files) await db.exec(readFileSync(path.join(dir, f), "utf8"));
  await seedDemo(async (text, params = []) => (await db.query(text, params)).rows as Record<string, unknown>[]);
  return db;
}

function start(ready?: Promise<PGlite>): Promise<PGlite> {
  g.__phDemoStartedAt = Date.now();
  const p = ready ?? build();
  p.catch(() => {
    if (g.__phDemoDb === p) g.__phDemoDb = undefined; // tenta de novo na próxima consulta
  });
  return p;
}

export function demoDb(): Promise<PGlite> {
  if (!g.__phDemoDb) {
    g.__phDemoDb = start();
    // Servidor acabou de ligar: assim que o banco estiver pronto, já deixa a cópia reserva do próximo login.
    g.__phDemoDb.then(() => prepareSpare()).catch(() => {});
  }
  return g.__phDemoDb;
}

/** Deixa uma cópia original pronta para o próximo login (assim ele não espera o banco ser montado). */
export function prepareSpare(): Promise<unknown> {
  const day = todayKey();
  if (g.__phDemoSpare?.day === day) return g.__phDemoSpare.db.catch(() => {});
  const db = build();
  g.__phDemoSpare = { day, db };
  db.catch(() => {
    if (g.__phDemoSpare?.db === db) g.__phDemoSpare = undefined;
  });
  return db.catch(() => {});
}

/** Joga fora tudo o que foi feito e recomeça com os dados fictícios originais. */
export async function resetDemo() {
  // Banco criado agora há pouco (servidor acabou de ligar, ou outro login acabou de recriar): já está original.
  // Também impede que vários logins seguidos recriem o banco sem parar.
  if (g.__phDemoDb && Date.now() - (g.__phDemoStartedAt ?? 0) < 15_000) return void (await g.__phDemoDb);
  const old = g.__phDemoDb;
  // Usa a cópia reserva se ela for de hoje (os dados fictícios são montados em volta da data atual).
  const spare = g.__phDemoSpare?.day === todayKey() ? g.__phDemoSpare.db : undefined;
  g.__phDemoSpare = undefined;
  console.log(`[demo] reset (${spare ? "cópia reserva" : "montando do zero"})`);
  const next = start(spare?.catch(() => build()));
  g.__phDemoDb = next;
  await next;
  // O banco antigo fica uns segundos para terminar consultas em andamento.
  if (old) setTimeout(() => old.then((d) => d.close()).catch(() => {}), 10_000);
}

// ───────────────────────── dados fictícios ─────────────────────────

const TZ = "America/Sao_Paulo";
const pad = (n: number) => String(n).padStart(2, "0");
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const ts = (d: string, min: number) => `${d}T${pad(Math.floor(min / 60))}:${pad(min % 60)}:00-03:00`;

let pwHash: string | null = null;
const demoHash = () => {
  if (!pwHash) {
    const salt = randomBytes(16);
    pwHash = `scrypt$${salt.toString("base64url")}$${scryptSync(DEMO_LOGINS.password, salt, 32).toString("base64url")}`;
  }
  return pwHash;
};

async function seedDemo(q: Run) {
  // Sorteio repetível: a demonstração começa sempre igual (relativa ao dia de hoje).
  let seed = 20261204;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const [hh, mm] = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date())
    .split(":")
    .map(Number);
  const nowMin = hh * 60 + mm;
  const month = today.slice(0, 7);

  // ---------- equipe fictícia (sem fotos de pessoas reais) ----------
  const team = [
    ["Rafael Torres", 40],
    ["Bruno Lima", 40],
    ["Diego Alves", 45],
    ["Marcos Vieira", 50],
  ] as const;
  const barbers = (await q("select id from barbers order by sort, id")) as { id: number }[];
  for (let i = 0; i < barbers.length; i++) {
    const [name, pct] = team[i] ?? [`Barbeiro ${i + 1}`, 40];
    await q("update barbers set name = $2, img = null, commission_pct = $3 where id = $1", [barbers[i].id, name, pct]);
  }
  const barberIds = barbers.map((b) => b.id);

  // ---------- acessos públicos da demonstração ----------
  const hash = demoHash();
  const [owner] = (await q(
    "insert into users (login, name, password_hash, role, email) values ($1, 'Dono (demonstração)', $2, 'owner', 'dono@exemplo.com') returning id, name",
    [DEMO_LOGINS.owner, hash],
  )) as { id: number; name: string }[];
  for (let i = 0; i < barberIds.length; i++) {
    const full = team[i]?.[0] ?? `Barbeiro ${i + 1}`;
    const login = full.split(" ")[0].toLowerCase();
    await q("insert into users (login, name, password_hash, role, barber_id, email) values ($1, $2, $3, 'barber', $4, $5)", [
      login,
      full,
      hash,
      barberIds[i],
      `${login}@exemplo.com`,
    ]);
  }

  const services = (await q("select id, name, duration_min, price_cents from services where active")) as {
    id: number;
    name: string;
    duration_min: number;
    price_cents: number;
  }[];
  const svc = (name: string) => services.find((s) => s.name === name);
  const weekly = (await q("select barber_id, weekday, works, start_min, end_min from weekly_hours")) as {
    barber_id: number;
    weekday: number;
    works: boolean;
    start_min: number;
    end_min: number;
  }[];

  // ---------- clientes fictícios ----------
  const firstNames = ["Lucas", "Mateus", "Gabriel", "Rafael", "Pedro", "João", "Thiago", "Bruno", "Felipe", "Diego", "Caio", "Vinícius", "André", "Rodrigo", "Marcelo", "Daniel", "Igor", "Leandro", "Henrique", "Samuel", "Renan", "Arthur", "Davi", "Enzo", "Wesley", "Kaio", "Murilo", "Otávio", "Jonas", "Ícaro"];
  const lastNames = ["Silva", "Souza", "Oliveira", "Lima", "Costa", "Pereira", "Alves", "Rocha", "Medeiros", "Dantas", "Freitas", "Cavalcanti", "Nunes", "Araújo", "Moura"];
  const clients: { id: number; name: string }[] = [];
  for (let i = 0; i < 42; i++) {
    const name = `${firstNames[i % firstNames.length]} ${lastNames[(i * 7) % lastNames.length]}`;
    const optin = rnd() < 0.62;
    const [row] = (await q(
      `insert into clients (name, phone, whatsapp_optin, optin_at, optin_source, created_at)
       values ($1, $2, $3, case when $3 then now() end, case when $3 then 'Marcou a caixinha ao agendar pelo site' end, now() - make_interval(days => $4)) returning id`,
      [name, `55849000${String(100 + i).padStart(5, "0")}`, optin, Math.floor(rnd() * 60) + 30],
    )) as { id: number }[];
    clients.push({ id: row.id, name });
  }
  const regulars = clients.slice(0, 12);
  const pickClient = () => (rnd() < 0.55 ? pick(regulars) : pick(clients));

  // ---------- dias especiais ----------
  let nextSat = addDays(today, 1);
  while (weekday(nextSat) !== 6) nextSat = addDays(nextSat, 1);
  const specials: [number | undefined, string, boolean, number | null, number | null, string][] = [
    [barberIds[3], nextSat, false, null, null, "Viagem"],
    [barberIds[0], addDays(today, 1), true, 600, 1020, "Entra às 10h, sai às 17h"],
    [barberIds[1], addDays(today, -9), false, null, null, "Folga"],
  ];
  for (const s of specials) {
    if (!s[0]) continue;
    await q("insert into day_overrides (barber_id, day, works, start_min, end_min, note) values ($1, $2, $3, $4, $5, $6)", s);
  }

  // ---------- planos e assinantes ----------
  const planDefs = [
    { name: "Plano Silver", desc: "Corte 4 vezes no mês!", price: 13000, items: [["Corte", 4]], site: true },
    { name: "Plano Gold", desc: "Corte e barba 4 vezes no mês", price: 24990, items: [["Corte", 4], ["Barba", 4]], site: true },
    { name: "Assinatura Basic", desc: "2 cortes por mês", price: 8990, items: [["Corte", 2]], site: false },
  ] as const;
  const plans: { id: number; price: number; items: Map<number, number> }[] = [];
  for (let i = 0; i < planDefs.length; i++) {
    const p = planDefs[i];
    const [row] = (await q(
      "insert into plans (name, description, price_cents, active, show_on_site, sort) values ($1, $2, $3, true, $4, $5) returning id",
      [p.name, p.desc, p.price, p.site, i + 1],
    )) as { id: number }[];
    const items = new Map<number, number>();
    for (const [sName, qty] of p.items) {
      const s = svc(sName);
      if (!s) continue;
      await q("insert into plan_items (plan_id, service_id, qty) values ($1, $2, $3)", [row.id, s.id, qty]);
      items.set(s.id, qty);
    }
    plans.push({ id: row.id, price: p.price, items });
  }
  const subs = new Map<number, { id: number; plan: (typeof plans)[number]; used: Map<number, number> }>();
  for (let i = 0; i < 9; i++) {
    const client = regulars[i];
    const plan = plans[i % 3 === 2 ? 2 : i % 2];
    const status = i === 8 ? "pausada" : "ativa";
    const [row] = (await q(
      `insert into subscriptions (client_id, plan_id, price_cents, due_day, started_on, status)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [client.id, plan.id, plan.price, [5, 10, 15, 20][i % 4], addDays(today, -40 - i * 17), status],
    )) as { id: number }[];
    if (status === "ativa") subs.set(client.id, { id: row.id, plan, used: new Map() });
  }

  // ---------- agendamentos (30 dias para trás e 7 para frente) ----------
  const menu: [string[], number][] = (
    [
      [["Corte"], 38], [["Corte", "Barba"], 20], [["Barba"], 10], [["Corte", "Sobrancelha"], 6], [["Pezinho"], 5],
      [["Barba terapia"], 4], [["Hidratação"], 3], [["Penteado"], 2], [["Limpeza de pele"], 3], [["Corte", "Pezinho"], 3],
      [["Luzes"], 2], [["Nevou"], 2], [["Progressiva"], 1], [["Botox"], 1],
    ] as [string[], number][]
  ).filter(([names]) => names.every(svc));
  const totalWeight = menu.reduce((a, [, w]) => a + w, 0);
  const pickCombo = () => {
    let r = rnd() * totalWeight;
    for (const [names, w] of menu) if ((r -= w) < 0) return names.map((n) => svc(n)!);
    return menu[0][0].map((n) => svc(n)!);
  };

  type Row = { barber: number; client: { id: number; name: string }; combo: typeof services; day: string; start: number; end: number; status: string; source: string; past: boolean; sub: number | null; discount: number };
  const rows: Row[] = [];
  for (let off = -30; off <= 7; off++) {
    const day = addDays(today, off);
    for (const b of barberIds) {
      const o = specials.find((s) => s[0] === b && s[1] === day);
      const w = weekly.find((x) => x.barber_id === b && x.weekday === weekday(day));
      const works = o ? o[2] : w?.works;
      if (!works || !w) continue;
      const startMin = o?.[3] ?? w.start_min;
      const endMin = o?.[4] ?? w.end_min;
      let fill = off < 0 ? 0.62 : off === 0 ? 0.58 : Math.max(0.12, 0.5 - off * 0.05);
      if (weekday(day) === 6) fill += 0.15;
      if (weekday(day) === 1) fill -= 0.12;
      let t = startMin;
      while (t < endMin) {
        if (rnd() < fill) {
          const combo = pickCombo();
          const dur = combo.reduce((a, s) => a + s.duration_min, 0);
          if (t + dur > endMin) break;
          const past = off < 0 || (off === 0 && t + dur <= nowMin);
          const r = rnd();
          const status = past ? (r < 0.06 ? "faltou" : r < 0.11 ? "cancelado" : "marcado") : r < 0.04 ? "cancelado" : "marcado";
          const client = pickClient();
          // Assinante: serviços do plano saem pela assinatura (até o limite do mês).
          let sub: number | null = null;
          let discount = 0;
          const s = subs.get(client.id);
          if (s && status === "marcado" && day.startsWith(month)) {
            // Só entra na assinatura se todos os serviços do plano nesse horário ainda couberem no limite do mês.
            const covered = combo.filter((c) => s.plan.items.has(c.id));
            if (covered.length && covered.every((c) => (s.used.get(c.id) ?? 0) < s.plan.items.get(c.id)!)) {
              sub = s.id;
              for (const c of covered) {
                s.used.set(c.id, (s.used.get(c.id) ?? 0) + 1);
                discount += c.price_cents;
              }
            }
          }
          rows.push({ barber: b, client, combo, day, start: t, end: t + dur, status, source: rnd() < 0.68 ? "site" : "painel", past, sub, discount });
          t += dur;
        } else {
          t += 15;
        }
      }
    }
  }
  const apptIds: number[] = [];
  for (let i = 0; i < rows.length; i += 300) {
    const part = rows.slice(i, i + 300);
    const ids = (await q(
      `insert into appointments (barber_id, client_id, service_id, service_name, price_cents, starts_at, ends_at, status, source, subscription_id, discount_cents, created_at)
       select b, c, s, n, p, st::timestamptz, en::timestamptz, stt, src, sub, dis, st::timestamptz - interval '2 days'
       from unnest($1::int[], $2::int[], $3::int[], $4::text[], $5::int[], $6::text[], $7::text[], $8::text[], $9::text[], $10::int[], $11::int[])
         as x(b, c, s, n, p, st, en, stt, src, sub, dis)
       returning id`,
      [
        part.map((r) => r.barber),
        part.map((r) => r.client.id),
        part.map((r) => r.combo[0].id),
        part.map((r) => r.combo.map((s) => s.name).join(" + ")),
        part.map((r) => r.combo.reduce((a, s) => a + s.price_cents, 0)),
        part.map((r) => ts(r.day, r.start)),
        part.map((r) => ts(r.day, r.end)),
        part.map((r) => r.status),
        part.map((r) => r.source),
        part.map((r) => r.sub),
        part.map((r) => r.discount),
      ],
    )) as { id: number }[];
    apptIds.push(...ids.map((x) => x.id));
  }

  // ---------- pagamentos dos atendimentos que já aconteceram ----------
  const pay: { day: string; kind: string; cat: string; method: string; cents: number; appt: number | null; barber: number | null; desc: string; at: string }[] = [];
  const methodOf = () => {
    const r = rnd();
    return r < 0.45 ? "pix" : r < 0.65 ? "dinheiro" : r < 0.85 ? "credito" : "debito";
  };
  rows.forEach((r, i) => {
    if (!r.past || r.status !== "marcado") return;
    const total = r.combo.reduce((a, s) => a + s.price_cents, 0) - r.discount;
    if (total > 0 && rnd() < 0.9) {
      const method = methodOf();
      const name = r.combo.map((s) => s.name).join(" + ");
      pay.push({ day: r.day, kind: "entrada", cat: "atendimento", method, cents: total, appt: apptIds[i], barber: r.barber, desc: `${name} · ${r.client.name}`, at: ts(r.day, r.end) });
      if (rnd() < 0.12) {
        pay.push({ day: r.day, kind: "entrada", cat: "gorjeta", method, cents: [500, 1000, 1500][Math.floor(rnd() * 3)], appt: apptIds[i], barber: r.barber, desc: `Gorjeta · ${r.client.name}`, at: ts(r.day, r.end) });
      }
    }
  });
  // Vendas de produto e despesas de alguns dias.
  for (let off = -30; off <= 0; off++) {
    const day = addDays(today, off);
    if (weekday(day) === 0) continue;
    if (rnd() < 0.5) pay.push({ day, kind: "entrada", cat: "produto", method: methodOf(), cents: pick([3500, 4500, 3990, 5500]), appt: null, barber: null, desc: pick(["Pomada modeladora", "Óleo para barba", "Shampoo para barba", "Balm pós-barba"]), at: ts(day, 960) });
    if (rnd() < 0.18) pay.push({ day, kind: "saida", cat: "despesa", method: "pix", cents: pick([4500, 8900, 12000, 25000]), appt: null, barber: null, desc: pick(["Produtos de limpeza", "Toalhas", "Lâminas", "Conta de luz"]), at: ts(day, 1000) });
  }

  // ---------- mensalidades do mês ----------
  const dueDays = [5, 10, 15, 20];
  let si = 0;
  for (const [, s] of subs) {
    const dueDay = dueDays[si % 4];
    const dueOn = `${month}-${pad(dueDay)}`;
    const paid = si % 3 !== 1 && dueOn <= today; // algumas vencidas, outras a vencer
    let paymentId: number | null = null;
    if (paid) {
      const method = methodOf();
      const [p] = (await q(
        `insert into payments (day, kind, category, method, amount_cents, user_id, description, created_at)
         values ($1, 'entrada', 'assinatura', $2, $3, $4, $5, $6) returning id`,
        [dueOn, method, s.plan.price, owner.id, "Mensalidade de assinatura", ts(dueOn, 600)],
      )) as { id: number }[];
      paymentId = p.id;
      await q(
        "insert into subscription_charges (subscription_id, due_on, amount_cents, paid_at, method, payment_id) values ($1, $2, $3, $4, $5, $6)",
        [s.id, dueOn, s.plan.price, ts(dueOn, 600), method, paymentId],
      );
    } else {
      await q("insert into subscription_charges (subscription_id, due_on, amount_cents) values ($1, $2, $3)", [s.id, dueOn, s.plan.price]);
    }
    si++;
  }

  for (let i = 0; i < pay.length; i += 400) {
    const part = pay.slice(i, i + 400);
    await q(
      `insert into payments (day, kind, category, method, amount_cents, appointment_id, barber_id, user_id, description, created_at)
       select d::date, k, c, m, v, a, b, $10, de, at::timestamptz
       from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::int[], $7::int[], $8::text[], $9::text[]) as x(d, k, c, m, v, a, b, de, at)`,
      [
        part.map((p) => p.day),
        part.map((p) => p.kind),
        part.map((p) => p.cat),
        part.map((p) => p.method),
        part.map((p) => p.cents),
        part.map((p) => p.appt),
        part.map((p) => p.barber),
        part.map((p) => p.desc),
        part.map((p) => p.at),
        owner.id,
      ],
    );
  }

  // ---------- caixa: dias anteriores fechados, hoje aberto ----------
  for (let off = -14; off <= 0; off++) {
    const day = addDays(today, off);
    if (weekday(day) === 0 && off !== 0) continue;
    const cashIn = pay.filter((p) => p.day === day && p.method === "dinheiro" && p.kind === "entrada").reduce((a, p) => a + p.cents, 0);
    const open = off === 0;
    await q(
      `insert into cash_sessions (day, opened_at, opened_by, opening_cents, closed_at, closed_by, counted_cents)
       values ($1, $2, $3, 10000, $4, $5, $6)`,
      [day, ts(day, 540), owner.id, open ? null : ts(day, 1210), open ? null : owner.id, open ? null : 10000 + cashIn],
    );
  }

  // ---------- produtos (sem fotos) ----------
  const products = [
    ["Pomada modeladora efeito seco", "Cabelo", "Fixação forte, efeito seco. 100 g.", 4500, 2200, 14, 3],
    ["Óleo para barba", "Barba", "Hidrata e dá brilho. 30 ml.", 3990, 1800, 2, 3],
    ["Shampoo para barba", "Barba", "Limpeza suave para todos os tipos de barba.", 3500, 1500, 9, 2],
    ["Balm pós-barba", "Barba", "Acalma a pele depois do barbear.", 4200, 2000, 0, 2],
    ["Pomada em pó", "Cabelo", "Volume e textura sem pesar.", 5500, 2600, 6, 2],
    ["Minoxidil 5%", "Tratamento", "Uso conforme orientação.", 8900, 5200, 4, 1],
  ] as const;
  for (let i = 0; i < products.length; i++) {
    const [name, cat, desc, price, cost, stock, min] = products[i];
    await q(
      `insert into products (name, category, description, price_cents, cost_cents, stock, stock_min, show_on_site, active, sort)
       values ($1, $2, $3, $4, $5, $6, $7, $8, true, $9)`,
      [name, cat, desc, price, cost, stock, min, i < 5, i + 1],
    );
  }

  // ---------- banner, chave Pix fictícia e um pouco de histórico ----------
  await q(
    `insert into site_banner (id, active, title, subtitle, cta_label, cta_service, ends_on)
     values (1, true, 'Corte + barba por R$ 60', 'De segunda a quarta, até o fim do mês. Agende online em 3 toques.', 'Quero agendar', 'Corte', $1)
     on conflict (id) do update set active = excluded.active, title = excluded.title, subtitle = excluded.subtitle,
       cta_label = excluded.cta_label, cta_service = excluded.cta_service, ends_on = excluded.ends_on`,
    [addDays(`${month}-01`, 40).slice(0, 7) + "-01"],
  );
  await q("insert into settings (key, value) values ('pix', $1) on conflict (key) do update set value = excluded.value", [
    JSON.stringify({ keyType: "aleatoria", key: "7d9f3c1e-2b4a-4c8e-9f10-5a6b7c8d9e0f", name: "PONTO H DEMO", city: "NATAL" }),
  ]);
  for (const [action, details, daysAgo] of [
    ["Alterou serviço", "Corte · 30 min · R$ 40.00", 12],
    ["Marcou folga", `barbeiro #${barberIds[3]} · ${nextSat.split("-").reverse().join("/")}`, 3],
    ["Atualizou o banner do site", "Corte + barba por R$ 60", 2],
  ] as const) {
    await q("insert into audit_log (user_id, user_name, action, details, ip, at) values ($1, $2, $3, $4, '177.0.0.1', now() - make_interval(days => $5))", [
      owner.id,
      owner.name,
      action,
      details,
      daysAgo,
    ]);
  }
}
