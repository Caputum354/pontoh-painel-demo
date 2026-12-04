"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireOwner } from "@/lib/auth";
import { q } from "@/lib/db";

/** Liga/desliga o aceite de mensagens no WhatsApp (ex.: cliente pediu para parar). */
export async function setOptin(clientId: number, optin: boolean) {
  const owner = await requireOwner();
  await q(
    `update clients set whatsapp_optin = $2, optin_at = case when $2 then coalesce(optin_at, now()) else null end,
       optin_source = $3 where id = $1`,
    [
      clientId,
      optin,
      `${optin ? "Aceite registrado no painel" : "Pediu para não receber"} por ${owner.name} em ${new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(new Date())}`,
    ],
  );
  await audit(owner, optin ? "Ligou mensagens de WhatsApp de um cliente" : "Desligou mensagens de WhatsApp de um cliente", `cliente #${clientId}`);
  revalidatePath("/painel/clientes");
}
