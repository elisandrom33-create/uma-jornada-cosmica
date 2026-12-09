-- Uma Jornada Cósmica — armazenamento privado de matérias exclusivas.
-- Execute no Supabase SQL Editor antes de publicar a versão protegida.
-- O conteúdo integral será importado separadamente, sem ficar em arquivo público do repositório.

create table if not exists public.conteudos_exclusivos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,120}$'),
  title text not null,
  content_html text not null,
  sources_html text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.conteudos_exclusivos enable row level security;
revoke all on table public.conteudos_exclusivos from public, anon, authenticated;
grant all on table public.conteudos_exclusivos to service_role;

-- A tabela de assinantes também deve ser acessada somente pelas APIs do servidor.
alter table public.assinantes enable row level security;
revoke all on table public.assinantes from public, anon, authenticated;
grant all on table public.assinantes to service_role;
