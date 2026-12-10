-- Uma Jornada Cósmica — registro de entregas do bundle (PDF + audiolivro)
-- e do audiolivro avulso, no mesmo padrão da tabela entregas_livro.
-- Execute no Supabase SQL Editor do projeto nhsldydymzeaegohjyzo ANTES de
-- ativar a venda do bundle / audiolivro: sem estas tabelas, a entrega por
-- e-mail falha (a API responde delivery_status "falhou" e registra o erro).
-- Não há DROP, DELETE ou TRUNCATE. As tabelas são acessadas somente pelas
-- APIs do servidor (service_role), como entregas_livro.

create table if not exists public.entregas_bundle (
  payment_id text primary key,
  email text not null,
  nome text not null default 'Leitor',
  status text not null default 'enviando',
  erro text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.entregas_audiolivro (
  payment_id text primary key,
  email text not null,
  nome text not null default 'Leitor',
  status text not null default 'enviando',
  erro text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.entregas_bundle enable row level security;
alter table public.entregas_audiolivro enable row level security;
revoke all on table public.entregas_bundle from public, anon, authenticated;
revoke all on table public.entregas_audiolivro from public, anon, authenticated;
grant all on table public.entregas_bundle to service_role;
grant all on table public.entregas_audiolivro to service_role;
