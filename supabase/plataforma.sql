-- ============================================================
-- Uma Jornada Cósmica — tabelas da comunidade
-- (comentários, curtidas e perfis)
--
-- COMO APLICAR: no painel do Supabase, abra SQL Editor, cole este
-- arquivo inteiro e clique em Run. Não precisa de nenhuma chave:
-- o SQL roda com as permissões do próprio painel.
--
-- DEPOIS DISSO, ainda falta (não é SQL):
--   1. Habilitar o provedor Google em Authentication > Providers >
--      Google (precisa de um cliente OAuth do Google).
--   2. A tabela `assinantes` (assinatura R$ 4,90/mês) é outro passo,
--      ligada ao webhook do Mercado Pago — não está neste arquivo.
--
-- Enquanto este SQL não for rodado, o site continua funcionando:
-- curtidas ficam salvas no aparelho do leitor e os comentários
-- mostram que a comunidade está sendo ativada.
-- ============================================================

-- ---------- Comentários ----------
create table if not exists public.comentarios (
  id uuid primary key default gen_random_uuid(),
  artigo_slug text not null,
  artigo_titulo text,
  user_id uuid not null,
  autor_nome text,
  autor_foto text,
  texto text not null check (char_length(texto) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists idx_comentarios_artigo
  on public.comentarios (artigo_slug, created_at);
create index if not exists idx_comentarios_user
  on public.comentarios (user_id, created_at desc);

alter table public.comentarios enable row level security;

drop policy if exists "comentarios_leitura_publica" on public.comentarios;
create policy "comentarios_leitura_publica"
  on public.comentarios for select
  using (true);

drop policy if exists "comentarios_criar_logado" on public.comentarios;
create policy "comentarios_criar_logado"
  on public.comentarios for insert
  to authenticated
  with check (auth.uid() = user_id);

-- ---------- Curtidas ----------
create table if not exists public.curtidas (
  id uuid primary key default gen_random_uuid(),
  artigo_slug text not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  unique (artigo_slug, user_id)
);
create index if not exists idx_curtidas_artigo
  on public.curtidas (artigo_slug);
create index if not exists idx_curtidas_user
  on public.curtidas (user_id);

alter table public.curtidas enable row level security;

drop policy if exists "curtidas_leitura_publica" on public.curtidas;
create policy "curtidas_leitura_publica"
  on public.curtidas for select
  using (true);

drop policy if exists "curtidas_criar_logado" on public.curtidas;
create policy "curtidas_criar_logado"
  on public.curtidas for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "curtidas_remover_propria" on public.curtidas;
create policy "curtidas_remover_propria"
  on public.curtidas for delete
  to authenticated
  using (auth.uid() = user_id);

-- ---------- Perfis ----------
create table if not exists public.perfis (
  user_id uuid primary key,
  nome text,
  foto text,
  bio text check (bio is null or char_length(bio) <= 280),
  updated_at timestamptz not null default now()
);

alter table public.perfis enable row level security;

drop policy if exists "perfis_leitura_publica" on public.perfis;
create policy "perfis_leitura_publica"
  on public.perfis for select
  using (true);

drop policy if exists "perfis_escrever_proprio" on public.perfis;
create policy "perfis_escrever_proprio"
  on public.perfis for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "perfis_atualizar_proprio" on public.perfis;
create policy "perfis_atualizar_proprio"
  on public.perfis for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
