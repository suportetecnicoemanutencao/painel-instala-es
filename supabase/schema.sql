-- =========================================================
-- Painel de Instalações Nebulize — estrutura no Supabase
-- Cole tudo em: Supabase > SQL Editor > New query > Run
-- =========================================================

-- Usuários do painel (vinculados ao Supabase Auth)
create table if not exists public.perfis (
  id uuid primary key references auth.users on delete cascade,
  nome text not null,
  admin boolean not null default false,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

-- Pedidos com instalação (registro completo em "dados")
create table if not exists public.instalacoes (
  deal_id text primary key,
  status text not null default 'aguardando',
  os_numero text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  dados jsonb not null
);
create unique index if not exists instalacoes_os_uk on public.instalacoes (os_numero) where os_numero is not null;
create index if not exists instalacoes_status_idx on public.instalacoes (status);

-- Negócios da etapa gatilho já verificados sem instalação (evita reler a cada varredura)
create table if not exists public.negocios_verificados (
  deal_id text primary key,
  motivo text,
  verificado_em timestamptz not null default now()
);

-- Eventos (webhooks, erros)
create table if not exists public.logs (
  id bigserial primary key,
  em timestamptz not null default now(),
  tipo text,
  msg text
);

-- ---------- Segurança (RLS) ----------
alter table public.perfis enable row level security;
alter table public.instalacoes enable row level security;
alter table public.negocios_verificados enable row level security;
alter table public.logs enable row level security;

create or replace function public.eh_usuario_painel()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and ativo);
$$;

drop policy if exists "painel le instalacoes" on public.instalacoes;
create policy "painel le instalacoes" on public.instalacoes
  for select to authenticated using (public.eh_usuario_painel());

drop policy if exists "le proprio perfil" on public.perfis;
create policy "le proprio perfil" on public.perfis
  for select to authenticated using (id = auth.uid());
-- Gravações acontecem só pelas Netlify Functions (service role). logs e negocios_verificados não têm acesso público.

-- ---------- Permissões (projetos novos do Supabase não liberam as tabelas automaticamente) ----------
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant select on public.instalacoes, public.perfis to authenticated;
grant execute on function public.eh_usuario_painel() to authenticated;

-- Atualização em tempo real do painel
do $$ begin
  alter publication supabase_realtime add table public.instalacoes;
exception when duplicate_object then null; end $$;

-- ---------- Primeiro administrador ----------
-- 1) Supabase > Authentication > Users > Add user (e-mail + senha, marque "Auto confirm")
-- 2) Troque o e-mail abaixo e rode:
-- insert into public.perfis (id, nome, admin)
-- select id, 'Thalison', true from auth.users where email = 'SEU_EMAIL@nebulize.com.br';
