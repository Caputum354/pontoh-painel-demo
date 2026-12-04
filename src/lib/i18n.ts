import { EN } from "./i18n-en";

// Tradução PT → EN de textos da tela, a partir do dicionário EN.
// Textos fixos: busca direta. Textos com partes variáveis ({0}, {1}…): viram expressões regulares.

type Pattern = { re: RegExp; slots: number[]; en: string; hint: string };

const EXACT = new Map<string, string>();
const PATTERNS: Pattern[] = [];

for (const [pt, en] of Object.entries(EN)) {
  if (!/\{\d\}/.test(pt)) {
    EXACT.set(pt, en);
    continue;
  }
  const slots: number[] = [];
  let hint = "";
  const src = pt
    .split(/(\{\d\})/)
    .map((part) => {
      const m = part.match(/^\{(\d)\}$/);
      if (m) {
        slots.push(Number(m[1]));
        return "([\\s\\S]*?)";
      }
      if (part.length > hint.length) hint = part;
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  PATTERNS.push({ re: new RegExp(`^${src}$`), slots, en, hint });
}
// Os mais específicos (mais texto fixo) primeiro.
PATTERNS.sort((a, b) => b.hint.length - a.hint.length);

const WEEKDAY: Record<string, string> = {
  domingo: "Sunday", segunda: "Monday", "terça": "Tuesday", quarta: "Wednesday",
  quinta: "Thursday", sexta: "Friday", "sábado": "Saturday",
};
const MONTH: Record<string, string> = {
  janeiro: "January", fevereiro: "February", "março": "March", abril: "April", maio: "May", junho: "June",
  julho: "July", agosto: "August", setembro: "September", outubro: "October", novembro: "November", dezembro: "December",
};

/** "terça, 2 de dezembro" → "Tuesday, December 2" · "dezembro de 2026" → "December 2026" */
function translateDate(s: string): string | null {
  let m = s.match(/^(\p{L}+)(?:-feira)?, (\d{1,2}) de (\p{L}+)(?: de (\d{4}))?$/iu);
  if (m && WEEKDAY[m[1].toLowerCase()] && MONTH[m[3].toLowerCase()])
    return `${WEEKDAY[m[1].toLowerCase()]}, ${MONTH[m[3].toLowerCase()]} ${m[2]}${m[4] ? `, ${m[4]}` : ""}`;
  m = s.match(/^(\d{1,2}) de (\p{L}+)(?: de (\d{4}))?$/iu);
  if (m && MONTH[m[2].toLowerCase()]) return `${MONTH[m[2].toLowerCase()]} ${m[1]}${m[3] ? `, ${m[3]}` : ""}`;
  m = s.match(/^(\p{L}+) de (\d{4})$/iu);
  if (m && MONTH[m[1].toLowerCase()]) return `${MONTH[m[1].toLowerCase()]} ${m[2]}`;
  return null;
}

/** Traduz um texto já sem espaços sobrando. Retorna null se não houver tradução. */
export function translate(text: string, depth = 0): string | null {
  const hit = EXACT.get(text);
  if (hit !== undefined) return hit;
  const date = translateDate(text);
  if (date) return date;
  if (depth > 1 || text.length > 600) return null;
  for (const p of PATTERNS) {
    if (p.hint && !text.includes(p.hint)) continue;
    const m = text.match(p.re);
    if (!m) continue;
    return p.en.replace(/\{(\d)\}/g, (_, n: string) => {
      const i = p.slots.indexOf(Number(n));
      const value = i >= 0 ? m[i + 1] : "";
      const inner = value.trim();
      return inner ? (translate(inner, depth + 1) ?? value) : value;
    });
  }
  return null;
}

/** Mantém os espaços das pontas do texto original (o React separa textos em pedaços). */
export function translateKeepingSpaces(raw: string): string | null {
  const core = raw.replace(/\s+/g, " ").trim();
  if (!core || !/\p{L}/u.test(core)) return null;
  const t = translate(core);
  if (t === null || t === core) return null;
  return raw.match(/^\s*/)![0] + t + raw.match(/\s*$/)![0];
}
