# Painel de Instalações — Nebulize (GitHub + Netlify + Supabase)

Pedido entra na etapa **Pedido De Venda Enviado** no Bitrix com `Instalação: R$ xxx` (> 0) ou `Instalação inclusa` no comentário → aparece no painel em **Aguardando agendamento** e o Bitrix recebe um comentário com o link do painel.
Fluxo: **Aguardando → Agendado → Em execução (O.S.) → Finalizado** (finalização automática pelo webhook do Infraspeak).

```
public/index.html                     painel (logo em LOGO_B64)
netlify/functions/api.mjs             /api/*  (ações do painel, usuários, logs)
netlify/functions/webhook-bitrix.mjs  /webhook/bitrix
netlify/functions/webhook-infraspeak.mjs  /webhook/infraspeak
netlify/functions/sync-agendado.mjs   roda a cada 10 min (varredura Bitrix + checagem Infraspeak)
netlify/lib/                          regras (detect, bitrix, infraspeak, core, db)
supabase/schema.sql                   tabelas + segurança
```

## 1. Supabase
1. Crie o projeto (região **South America (São Paulo)**).
2. **SQL Editor** → cole `supabase/schema.sql` → **Run**.
3. **Authentication → Sign In / Providers → Email**: desative **"Allow new users to sign up"** (só admin cria usuários).
4. **Authentication → Users → Add user**: seu e-mail + senha, marque *Auto confirm*.
5. No SQL Editor rode (com seu e-mail):
   ```sql
   insert into public.perfis (id, nome, admin)
   select id, 'Thalison', true from auth.users where email = 'SEU_EMAIL@nebulize.com.br';
   ```
6. **Project Settings → API**: copie *Project URL*, *anon public* e *service_role*.

## 2. GitHub + Netlify
1. Crie um repositório (privado) e suba esta pasta.
2. Netlify → **Add new site → Import from Git** → escolha o repositório (build já vem do `netlify.toml`).
3. **Site configuration → Environment variables**:

| Variável | Valor |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | anon public |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role (**secreta**) |
| `BITRIX_WEBHOOK_URL` | URL do webhook de entrada (ex.: `https://nebulize.bitrix24.com.br/rest/1/xxxx/`) |
| `BITRIX_PORTAL` | `https://nebulize.bitrix24.com.br` |
| `BITRIX_OUTBOUND_TOKEN` | token do webhook de saída |
| `TRIGGER_STAGE_NAME` | `Pedido De Venda Enviado` |
| `STAGE_ID_AO_FINALIZAR` | (opcional) etapa para mover ao finalizar, ex.: `C2:EXECUTING` |
| `INFRASPEAK_WEBHOOK_KEY` | chave longa aleatória que você inventa |
| `INFRASPEAK_WEBHOOK_SECRET` | (opcional) mesmo secret do webhook no Infraspeak |
| `INFRASPEAK_TOKEN` | (opcional) token da API → botão "Verificar agora" |
| `BITRIX_COMENTAR` | `1` (use `0` para não comentar no Bitrix) |

4. **Deploys → Trigger deploy**. A URL do site (ex.: `https://instalacoes-nebulize.netlify.app`) é usada nos links do Bitrix automaticamente (ou defina `PUBLIC_URL` se usar domínio próprio).

## 3. Bitrix24
- **Webhook de entrada** (Aplicativos → Desenvolvedores → Outro → Webhook de entrada): permissões **crm** e **user** → URL em `BITRIX_WEBHOOK_URL`.
- **Webhook de saída**: URL `https://SEU-SITE.netlify.app/webhook/bitrix`, evento **Atualizar negócio (ONCRMDEALUPDATE)** → token em `BITRIX_OUTBOUND_TOKEN`.
- A varredura a cada 10 min garante que nenhum pedido se perca; **Importar pedido** traz qualquer negócio pelo ID.

## 4. Infraspeak
Configurações → Integrações → Webhooks → **Criar webhook**
- URL: `https://SEU-SITE.netlify.app/webhook/infraspeak?key=SUA_INFRASPEAK_WEBHOOK_KEY` · Método POST
- Evento **FAILURE_CLOSED** (e outro com **FAILURE_STARTED** para "Em execução")
- Secret = `INFRASPEAK_WEBHOOK_SECRET`

No primeiro webhook real, confira em **Admin → Eventos recentes** qual número de O.S. o Infraspeak enviou (o painel compara com `id`, `failure_id` e `local_id`).

## Observações
- Após alterar variáveis no Netlify, faça novo deploy.
- Plano gratuito do Supabase pausa projetos sem atividade por 7 dias — a varredura a cada 10 min mantém ativo.
- Nunca coloque a `service_role` no código/GitHub — só nas variáveis do Netlify.
