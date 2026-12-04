import sharp from "sharp";
import { q } from "./db";
import { openSecret, sealSecret } from "./totp";

// Geração de imagem do banner com o Cloudflare Workers AI. Conta grátis: 10.000 "neurons" por dia.
//  - Qualidade alta: FLUX.2 klein 9B (~1.400 neurons por imagem → umas 7 por dia).
//  - Rápida: FLUX.2 klein 4B (~150 neurons → umas 60 por dia).
// Antes de gerar, um modelo de visão (Moondream) olha cada foto de referência e descreve a pessoa; essa descrição
// entra no pedido e aparece na tela ("A IA viu…"), para conferir que a referência foi entendida.
// Passando do limite no plano grátis, a Cloudflare só recusa até o dia seguinte (não cobra).

const API = "https://api.cloudflare.com/client/v4/accounts";
const MODELS = { alta: "@cf/black-forest-labs/flux-2-klein-9b", rapida: "@cf/black-forest-labs/flux-2-klein-4b" } as const;
const TEXT_ONLY_MODEL = "@cf/black-forest-labs/flux-1-schnell"; // reserva, só texto
const VISION_MODEL = "@cf/moondream/moondream3.1-9B-A2B"; // descreve as fotos de referência
const WRITER_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct"; // monta o pedido em inglês e resume em português

export type Quality = keyof typeof MODELS;
export type AiCreds = { accountId: string; token: string };
export type GenResult = { image: Buffer; seen: string[] };

export async function getAiCreds(): Promise<AiCreds | null> {
  const [row] = await q<{ value: { accountId: string; sealed: string } }>("select value from settings where key = 'cloudflare_ai'");
  if (!row?.value?.accountId || !row.value.sealed) return null;
  const token = openSecret(row.value.sealed);
  return token ? { accountId: row.value.accountId, token } : null;
}

export async function saveAiCreds(creds: AiCreds | null) {
  if (!creds) {
    await q("delete from settings where key = 'cloudflare_ai'");
    return;
  }
  await q(
    `insert into settings (key, value, updated_at) values ('cloudflare_ai', $1::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify({ accountId: creds.accountId, sealed: sealSecret(creds.token) })],
  );
}

type CfResponse = { success?: boolean; errors?: { code?: number; message?: string }[]; result?: Record<string, unknown> };

const url = (creds: AiCreds, model: string) => `${API}/${encodeURIComponent(creds.accountId)}/ai/run/${model}`;

async function runJson(creds: AiCreds, model: string, body: unknown, timeoutMs: number): Promise<{ status: number; data: CfResponse | null }> {
  const res = await fetch(url(creds, model), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${creds.token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as CfResponse | null };
}

/** Texto de resposta de um modelo de texto (formatos antigo e novo da Cloudflare). */
function textOf(data: CfResponse | null): string {
  const r = (data?.result ?? {}) as { response?: unknown; choices?: { message?: { content?: string } }[] };
  if (typeof r.response === "string") return r.response;
  if (r.response && typeof r.response === "object") return JSON.stringify(r.response);
  return r.choices?.[0]?.message?.content ?? "";
}

/** Texto devolvido pelo modelo de visão (aceita os formatos conhecidos da Cloudflare). */
function visionText(data: CfResponse | null): string | null {
  const r = (data?.result ?? data ?? {}) as Record<string, unknown>;
  const inner = (typeof r.result === "object" && r.result ? r.result : r) as Record<string, unknown>;
  for (const k of ["answer", "caption", "response", "description", "text", "output"]) {
    const v = inner[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const reasoning = inner.reasoning as { text?: string } | undefined;
  if (typeof reasoning?.text === "string" && reasoning.text.trim()) return reasoning.text.trim();
  return typeof data?.result === "string" && (data.result as string).trim() ? (data.result as string).trim() : null;
}

/** O modelo de visão descreve a pessoa (ou a cena) da foto de referência, em inglês. */
async function describeRef(creds: AiCreds, png: Buffer): Promise<string | null> {
  const image = `data:image/jpeg;base64,${(await sharp(png).flatten({ background: "#000" }).jpeg({ quality: 85 }).toBuffer()).toString("base64")}`;
  const question =
    "Describe the main person in this photo for an image generator, in one or two sentences: gender, approximate age, skin tone, " +
    "hair (color, length, style), beard, face shape, notable features and clothing. If there is no person, describe the main subject.";
  // Duas formas de pedir (a resposta do modelo varia conforme a tarefa); fica com a primeira que vier preenchida.
  const attempts = [
    { task: "caption", image, caption_length: "normal", stream: false },
    { task: "query", image, question, stream: false, max_tokens: 400 },
  ];
  for (const body of attempts) {
    try {
      const { status, data } = await runJson(creds, VISION_MODEL, body, 25_000);
      const answer = visionText(data);
      if (status === 200 && answer) return answer.slice(0, 500);
      console.error(`Cloudflare visão (${body.task}) ${status}:`, JSON.stringify(data).slice(0, 600));
    } catch (err) {
      console.error(`Cloudflare visão (${body.task}) falhou:`, err instanceof Error ? err.message : err);
    }
  }
  return null;
}

/**
 * Monta o pedido final em inglês (a pessoa da referência primeiro, depois a cena e o estilo)
 * e um resumo em português do que a IA viu em cada foto, para mostrar na tela.
 */
async function writePrompt(creds: AiCreds, idea: string, descs: (string | null)[]): Promise<{ prompt: string; seenPt: string[] }> {
  const refs = descs.map((d, i) => `image ${i}: ${d ?? "(no description available)"}`).join("\n");
  const style =
    "Style: professional photo for the website banner of a premium men's barbershop, black and gold color palette, dramatic cinematic lighting, " +
    "shallow depth of field, wide composition. No text, no letters, no numbers, no logos, no watermark.";
  const fallback = () => {
    const keep = descs.length
      ? descs.map((d, i) => `The person from image ${i}${d ? ` (${d})` : ""} must keep exactly the same face, hair, beard and skin tone.`).join(" ") + " "
      : "";
    return { prompt: `${keep}Scene: ${idea}. ${style}`.slice(0, 2048), seenPt: descs.map((d) => d ?? "Não consegui descrever esta foto.") };
  };
  try {
    const { status, data } = await runJson(
      creds,
      WRITER_MODEL,
      {
        messages: [
          {
            role: "system",
            content:
              "You write prompts for the FLUX.2 image model, which receives reference photos named image 0, image 1, etc. " +
              'Reply ONLY with JSON: {"prompt": string, "seen_pt": string[]}. ' +
              "prompt (English, max 120 words): start by stating that the person in each reference image must appear with exactly the same face, " +
              "hair, beard, skin tone and build (cite 'image N' and its short description); then describe the scene the user asked for; end with the style line given. " +
              "seen_pt: one short sentence in Brazilian Portuguese per reference image saying what it shows (e.g. 'Homem jovem, cabelo preto curto, barba cheia, camisa cinza').",
          },
          {
            role: "user",
            content: `User request (Portuguese): ${idea}\n\nReference images:\n${refs || "(none)"}\n\n${style}`,
          },
        ],
        max_tokens: 400,
        temperature: 0.2,
      },
      25_000,
    );
    const text = textOf(data);
    const json = text.match(/\{[\s\S]*\}/)?.[0];
    if (status !== 200 || !json) return fallback();
    const parsed = JSON.parse(json) as { prompt?: string; seen_pt?: string[] };
    if (!parsed.prompt || parsed.prompt.length < 20) return fallback();
    const seenPt = descs.map((d, i) => parsed.seen_pt?.[i] ?? d ?? "Não consegui descrever esta foto.");
    return { prompt: parsed.prompt.slice(0, 2048), seenPt };
  } catch {
    return fallback();
  }
}

async function runFlux(creds: AiCreds, model: string, prompt: string, refs: Buffer[]): Promise<{ status: number; data: CfResponse | null }> {
  const form = new FormData();
  form.set("prompt", prompt);
  form.set("width", "1280");
  form.set("height", "720");
  refs.slice(0, 4).forEach((png, i) => form.set(`input_image_${i}`, new Blob([new Uint8Array(png)], { type: "image/png" }), `ref${i}.png`));
  const res = await fetch(url(creds, model), {
    method: "POST",
    headers: { authorization: `Bearer ${creds.token}` },
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as CfResponse | null };
}

function imageOf(data: CfResponse | null): string | undefined {
  return (data?.result as { image?: string } | undefined)?.image ?? (data as { image?: string } | null)?.image;
}

function explain(status: number, data: CfResponse | null, quality: Quality): string {
  const msg = (data?.errors ?? []).map((e) => `${e.code ?? ""} ${e.message ?? ""}`).join(" · ");
  console.error(`Cloudflare AI ${status}:`, msg.slice(0, 600));
  if (status === 401 || status === 403 || /auth/i.test(msg))
    return "A Cloudflare recusou a chave. Confira o código da conta e a chave (precisa ser uma chave do Workers AI).";
  if (status === 404) return "Código da conta não encontrado na Cloudflare. Confira se copiou o Account ID certinho.";
  if (status === 429 || /neuron|limit|quota|capacity/i.test(msg))
    return quality === "alta"
      ? "A cota grátis de hoje para qualidade alta acabou. Tente a opção Rápida ou volte depois das 21h (horário de Brasília)."
      : "A cota grátis de hoje acabou. Ela volta às 21h (horário de Brasília).";
  return `A Cloudflare não conseguiu gerar a imagem (erro ${status}). Tente de novo ou descreva de outro jeito.`;
}

/**
 * Gera uma imagem a partir da descrição (em português) e das fotos de referência (PNG < 512 px).
 * Devolve a imagem e o que a IA viu em cada referência (em português).
 */
export async function generateImage(idea: string, refs: Buffer[] = [], quality: Quality = "alta"): Promise<GenResult> {
  const creds = await getAiCreds();
  if (!creds) throw new Error("Cole o código da conta e a chave da Cloudflare no fim da página para gerar imagens.");
  const descs = await Promise.all(refs.map((r) => describeRef(creds, r)));
  const { prompt, seenPt } = await writePrompt(creds, idea, descs);

  let { status, data } = await runFlux(creds, MODELS[quality], prompt, refs);
  // Sem fotos de referência e o modelo indisponível: usa o modelo antigo (só texto).
  if ((status === 400 || status === 404) && !refs.length) {
    ({ status, data } = await runJson(creds, TEXT_ONLY_MODEL, { prompt, steps: 6 }, 60_000));
  }
  const b64 = imageOf(data);
  if (status !== 200 || !b64) throw new Error(explain(status, data, quality));
  return { image: Buffer.from(b64, "base64"), seen: seenPt };
}
