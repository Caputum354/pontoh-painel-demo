# Ponto.H Barbearia — painel de gestão (demo)

Painel de gestão da **Ponto.H Barbearia**: agenda dos barbeiros, caixa, clientes, assinaturas, produtos, banner do site com IA e Pix automático. Ele também alimenta o [site de agendamento](https://pontoh-barbearia.vercel.app/), que fica em outro repositório: [pontoh-barbearia](https://github.com/Caputum354/pontoh-barbearia).

🔗 **Demonstração:** [pontoh-painel-demo.vercel.app](https://pontoh-painel-demo.vercel.app)

| Perfil | Login | Senha |
|---|---|---|
| Dono (vê tudo) | `demo` | `pontoh-demo` |
| Barbeiro (só a própria agenda) | `rafael` | `pontoh-demo` |

Todos os dados da demonstração são **fictícios** e voltam ao original **a cada login**: pode mexer à vontade.
A demonstração **não se conecta a nenhum banco de dados**. Ela roda um PostgreSQL inteiro em memória, dentro do próprio servidor, criado a partir dos mesmos arquivos de `db/`.

🌐 **Português / English:** a demonstração tem um botão **PT / EN** no canto inferior direito, que traduz o painel inteiro para inglês.

> *English summary at the end of this page.*

---

## O sistema em duas peças

| Peça | O que é | Quem usa |
| --- | --- | --- |
| **Site** ([repositório](https://github.com/Caputum354/pontoh-barbearia)) | Vitrine da barbearia e agendamento online | Clientes |
| **Painel** (este repositório) | Agenda, caixa, clientes, assinaturas, produtos e ajustes, com o banco de dados | Dono e barbeiros |

O site não tem banco de dados. Tudo o que ele mostra vem do painel: serviços, preços, barbeiros, horários livres, banner, produtos, planos e a regra do Pix. Quando o dono muda algo no painel, o site se atualiza na hora.

---

## Funcionalidades

### 📅 Agenda

- **Grade do dia**, com uma coluna por barbeiro e linhas de 30 minutos, da abertura da barbearia até meia-noite. Uma linha vermelha marca a hora atual.
- **Ao vivo**: a agenda se atualiza sozinha, então um agendamento feito no site aparece sem recarregar a página.
- **Cores por situação**: marcado, atendido, faltou, aguardando Pix e pago.
- Toque num horário livre para **marcar um cliente** na hora.
- Toque num agendamento para abrir o **cartão do atendimento**. Nele dá para:
  - ver os serviços e o valor e saber se o cliente marcou pelo site ou pelo painel;
  - marcar **falta** (e desfazer);
  - **cancelar**, com devolução automática do Pix quando o pagamento foi online;
  - **receber o pagamento** (veja "Receber no balcão");
  - **usar a assinatura** do cliente, mostrando quanto ele já usou no mês.
- **Editar disponibilidade** direto na grade: tocar nas células abre ou fecha horários daquele dia. Fora do expediente, o toque estende o dia até ali.
- **Navegação entre dias**: dia anterior, próximo dia e ir para uma data. Os horários que já passaram ficam recolhidos.
- O **barbeiro** vê e mexe só na própria coluna. O dono vê todos.

### ➕ Novo horário (encaixe manual)

Serve para o cliente que ligou, mandou mensagem ou chegou sem marcar.

- Escolha os serviços (a soma do tempo e do preço aparece na hora), o barbeiro, o dia e o horário.
- O painel sugere só os **horários livres** e também aceita digitar um horário de encaixe.
- Se o WhatsApp já é de um cliente, o painel usa o cadastro que existe.

### 💵 Receber no balcão

- Formas de pagamento: **Dinheiro, Pix, Crédito, Débito e Outro**, com desconto e **gorjeta**.
- **Pix com QR Code**:
  - **estático**: gerado com a chave da barbearia, já com o valor certo. O barbeiro confirma que o pagamento caiu;
  - **automático**: confirma sozinho quando o cliente paga. Aparece "Pix recebido" e o horário fica verde.
- O valor entra no **Caixa** do dia e conta na **comissão** do barbeiro.

### 🧾 Caixa

- **Abrir caixa** com o troco da gaveta e **fechar** com o dinheiro contado. O painel mostra quanto deveria ter e a diferença.
- **Lançamentos manuais**: venda de produto, outra entrada, despesa, retirada e reforço de troco. Um lançamento pode ser **desfeito**.
- **Entradas por forma de pagamento**, **fluxo de caixa por dia** (gráfico de entradas e saídas) e **a receber** (atendimentos ainda não pagos).
- **Comissões dos barbeiros** no período: a % de cada um aplicada sobre o que foi recebido. Gorjetas são 100% do barbeiro.
- Filtros de período: hoje, últimos 7 dias, este mês e mês passado.

### 📊 Resumo

- **Faturado, ticket médio, faltas, clientes novos** (primeira visita) e **ainda a receber** no período.
- Gráficos de **faturamento por dia**, **serviços que mais faturam** e **resultado por barbeiro**.
- **Atividade recente**: tudo o que é feito no painel fica registrado (quem fez, o quê e quando), junto com as tentativas de senha errada.

### 👥 Clientes

- Busca por nome, telefone ou anotação.
- Visitas, total gasto, última visita e próximo horário marcado.
- **Consentimento para WhatsApp**: mostra quem aceitou receber mensagens e de onde veio o aceite (site ou painel). O dono pode ligar ou desligar, e a mudança fica registrada.

### ⭐ Assinaturas (Clube)

- **Planos mensais** com preço, frase de destaque e o que cada um inclui (ex.: "4× Corte por mês"). Os planos marcados **"Mostrar no site"** aparecem na seção Clube do site.
- **Assinantes**: plano, valor (pode ser diferente do plano), dia de vencimento e situação (ativa, pausada ou cancelada).
- **Mensalidades do mês**: pagas, vencidas e a vencer. Receber uma mensalidade lança o valor no Caixa, e esse recebimento pode ser desfeito.
- **Uso no mês**: na Agenda, o atendimento coberto pela assinatura sai com o valor zerado. O painel avisa quando o cliente já usou tudo o que o plano inclui no mês.

### 🛍️ Produtos

- Nome, categoria, descrição, preço de venda, preço de custo, **estoque** e estoque mínimo (aviso de **estoque baixo**).
- **Foto do produto**: a imagem é reduzida no navegador e convertida para WebP no servidor.
- Botões rápidos para pôr ou tirar 1 do estoque, e valor total em estoque.
- Os produtos marcados **"Mostrar no site"** aparecem na vitrine do site, com o selo "Esgotado" quando o estoque acaba.

### 🖼️ Banner do site, com imagem por IA

- Título, texto, botão (que pode abrir o agendamento com um serviço já escolhido) e período da promoção.
- **Prévia** de como o banner fica no site e botão para ligar ou desligar.
- **Imagem gerada por IA**, grátis:
  - o dono descreve a cena em português;
  - pode escolher até 4 **fotos de referência** do site, como o rosto de um barbeiro;
  - a IA descreve cada foto, mostra "o que viu" e gera a imagem no estilo preto e dourado da marca, sem letras;
  - há duas qualidades: **Alta**, que segue melhor as fotos, e **Rápida**.
- Também dá para **enviar uma foto** própria.

### 🗓️ Disponibilidade

- **Semana padrão** de cada barbeiro: entrada, saída e pausa, com o atalho "copiar segunda para terça–sexta".
- **Dias especiais**: folga, horário diferente ou sair mais cedo, valendo só para aquele dia, com observação.
- O painel não deixa dar folga num dia ou fechar um horário que já tem cliente marcado.

### ⚙️ Ajustes (dono)

- **Serviços e preços**: nome, preço, duração, marcação de química e se aparece no site.
- **Barbeiros**: nome, comissão % e "atendendo". Um barbeiro inativo sai da agenda e do site, mas o histórico continua.
- **Horário de funcionamento**: é o horário que aparece no site. Se um barbeiro atende fora dele, a barbearia se ajusta sozinha. A opção "Encaixar os barbeiros" faz o contrário.
- **Chave Pix da barbearia**, para o QR Code estático do balcão.
- **Pix automático** por **Mercado Pago** ou pela **API Pix do Sicredi** (padrão do Banco Central):
  - o dono escolhe "por onde cobrar";
  - o Sicredi só pode ser escolhido depois que o teste de conexão passa;
  - cada cobrança é conferida e devolvida pelo mesmo intermediador que a criou.
- **Pix no agendamento pelo site**:
  - quando cobrar: nunca, só nas químicas ou sempre;
  - quanto cobrar: o valor inteiro ou um sinal em %;
  - prazo para pagar. Se o cliente não pagar a tempo, o horário é cancelado e liberado sozinho.
- **Acessos**: criar contas de Dono e de Barbeiro, trocar senhas e remover acessos.

### 🔐 Segurança

- **Verificação em duas etapas (TOTP)** com app autenticador e **códigos de recuperação**. É obrigatória para quem vê ganhos e dados de clientes.
- **Aparelhos conectados**, com a opção de desconectar um ou todos os outros.
- Troca de senha e de e-mail. Trocar a senha desconecta os outros aparelhos.
- **Bloqueio por tentativas erradas**, por login e por IP.
- **Registro de auditoria** de todas as ações.

### 🌐 Botão de idioma (PT / EN)

- O botão traduz a tela inteira: textos, botões, mensagens do servidor, confirmações, datas e nomes dos serviços. A escolha fica salva no navegador.
- Ele funciona por um dicionário PT → EN que acompanha as mudanças da tela em tempo real. O painel em si continua escrito em português.
- O botão só aparece quando a instalação liga essa opção, como nesta demonstração.

---

## Perfis de acesso

| Perfil | O que vê e faz |
| --- | --- |
| **Dev** | Tudo, incluindo gerenciar outras contas Dev |
| **Dono** | Tudo: agenda de todos, caixa, resumo, clientes, assinaturas, produtos, banner e ajustes |
| **Barbeiro** | Só a própria agenda e a própria disponibilidade |

Dev e Dono precisam da verificação em duas etapas.

---

## Segurança e privacidade

- **Nenhuma chave fica no código.** As credenciais de serviços externos são coladas pelo dono em Ajustes e ficam **guardadas criptografadas** no banco. Elas nunca voltam para a tela.
- O site conversa com o painel **só de servidor para servidor**, autenticado. O navegador do cliente nunca fala com o painel.
- O login usa senhas com hash forte, sessões no banco com cookie seguro, bloqueio por tentativas e 2FA.
- As confirmações de pagamento recebidas de fora servem só de aviso: o painel sempre consulta a situação real no intermediador antes de dar um Pix como pago.
- A demonstração não tem conexão com banco de dados nenhum: usa um PostgreSQL em memória ([PGlite](https://pglite.dev/)) com dados fictícios, recriado a cada login. Nela, contas, senhas e chaves de serviços externos não podem ser alteradas, e o painel não conversa com o site.

---

## Tecnologias

- [Next.js 16](https://nextjs.org/) (App Router, Server Components, Server Actions)
- React 19 + TypeScript
- Tailwind CSS 4
- PostgreSQL serverless ([Neon](https://neon.tech/)); na demonstração, PostgreSQL em memória ([PGlite](https://pglite.dev/))
- `sharp` (imagens WebP) e `qrcode` (QR Code Pix)
- Hospedagem na Vercel

## Rodando localmente

```bash
npm install
cp .env.example .env.local   # preencha com os seus valores
npm run dev                  # http://localhost:3000
```

**Jeito mais rápido (sem banco nenhum):** defina `DEMO_MODE=1` e `SESSION_SECRET` (32+ caracteres) no `.env.local`. O painel sobe com os dados fictícios em memória e os acessos da tabela acima.

**Com banco de verdade:**

1. Crie um banco PostgreSQL e rode os arquivos de `db/` em ordem: `schema.sql`, `seed.sql` e depois os numerados (`002_…` até `011_…`).
2. Opcional: `db/demo-seed.mjs` enche o banco com dados fictícios para testar.
3. Abra `/painel/login` e crie a primeira conta (Dev). Depois, em Ajustes → Acessos, crie as contas do dono e dos barbeiros.

Para mostrar o botão PT / EN, defina `LANG_SWITCH=1` no ambiente.

Os serviços externos (Pix automático e gerador de imagens) são opcionais. Sem eles o painel funciona normalmente, e as credenciais são configuradas pela tela de Ajustes, nunca no código.

## Estrutura

```
src/
├── app/
│   ├── painel/
│   │   ├── login/           # login e 2FA
│   │   └── (app)/           # agenda, novo, caixa, resumo, clientes, assinaturas,
│   │                        # produtos, banner, disponibilidade, ajustes, segurança
│   ├── api/                 # rotas usadas pelo site e avisos de pagamento
│   └── LangSwitch.tsx       # botão PT / EN
└── lib/                     # banco, login, agenda, caixa, Pix, assinaturas, IA, i18n
                             # demo.ts + demo-db.ts: modo demonstração em memória
db/                          # esquema e migrações do PostgreSQL
```

---

## English summary

**Ponto.H Barbearia admin panel**: the management side of a real barbershop's booking system. [Live demo](https://pontoh-painel-demo.vercel.app): log in as owner `demo` or barber `rafael`, password `pontoh-demo`. Use the **PT / EN** button at the bottom right to switch the interface to English.

The demo has **no database connection**: it runs a full in-memory PostgreSQL (PGlite) inside the server, built from the same `db/` files and filled with fictional data, and it **resets on every login**. Accounts, passwords and external service keys can't be changed there.

- **Schedule**: a per-barber day grid with live updates. Tap a slot to book, mark no-shows, cancel with an automatic Pix refund, receive payment, or use the client's subscription. Availability can be edited right in the grid.
- **Counter payments**: cash, card or Pix. Pix can be a static QR or an auto-confirmed one. Discounts, tips and barber commissions are supported.
- **Cash register**: open and close with the cash count, manual entries, daily cash-flow chart, receivables and commissions.
- **Overview**: revenue, average ticket, no-shows, new clients, charts and a full activity log.
- **Clients**: search, visits, total spent, last and next visit, and WhatsApp consent tracking.
- **Subscriptions (Club)**: monthly plans shown on the website, subscribers, monthly fees (paid, overdue, upcoming) and usage limits.
- **Products**: stock with low-stock alerts, photos and a website showcase.
- **Website banner**: a promotion banner with **AI-generated images** that can keep the look of chosen reference photos.
- **Availability**: a standard week and special days per barber.
- **Settings**: services, barbers, opening hours and the shop's Pix key. **Automatic Pix** can go through Mercado Pago or the Sicredi Pix API (the Brazilian Central Bank standard), with a booking-deposit rule and a payment deadline. Logins are managed here too.
- **Security**: mandatory TOTP two-step verification with recovery codes, device sessions, lockout on failed attempts and an audit log. Third-party credentials are stored encrypted and are never in the code.

**Stack:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, serverless PostgreSQL (Neon; PGlite in the demo) and Vercel.

**Run it locally without a database:** set `DEMO_MODE=1` and a 32+ character `SESSION_SECRET` in `.env.local`, then `npm install && npm run dev`.
