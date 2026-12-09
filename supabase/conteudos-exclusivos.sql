-- Uma Jornada Cósmica — armazenamento privado de matérias exclusivas.
-- Execute este arquivo no Supabase SQL Editor.
-- O corpo das matérias será inserido por um script de carga separado.
create table if not exists public.conteudos_exclusivos (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  content_html text not null,
  sources_html text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.conteudos_exclusivos enable row level security;
revoke all on table public.conteudos_exclusivos from anon, authenticated;
grant all on table public.conteudos_exclusivos to service_role;


-- O navegador não consulta mais a tabela de assinantes diretamente.
-- A verificação é feita pelas APIs do servidor com a service_role.
alter table public.assinantes enable row level security;
revoke all on table public.assinantes from public, anon, authenticated;
grant all on table public.assinantes to service_role;
