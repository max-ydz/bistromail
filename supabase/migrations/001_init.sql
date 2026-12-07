-- BistroMail - Migration initiale Supabase (PostgreSQL + pgvector + Storage)
-- À exécuter dans Supabase -> SQL Editor -> New Query

create extension if not exists vector;
create extension if not exists pgcrypto;

-- 1. Connexions OAuth Gmail par utilisateur
create table if not exists public.user_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  google_access_token text,
  google_refresh_token text,
  token_expires_at timestamptz,
  needs_reconnect boolean not null default false,
  last_sync_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.user_connections enable row level security;

drop policy if exists "user_connections_select_own" on public.user_connections;
create policy "user_connections_select_own"
  on public.user_connections for select
  using (auth.uid() = user_id);

drop policy if exists "user_connections_insert_own" on public.user_connections;
create policy "user_connections_insert_own"
  on public.user_connections for insert
  with check (auth.uid() = user_id);

drop policy if exists "user_connections_update_own" on public.user_connections;
create policy "user_connections_update_own"
  on public.user_connections for update
  using (auth.uid() = user_id);

-- 2. Emails indexés
create table if not exists public.emails (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gmail_id text not null,
  thread_id text,
  from_name text,
  from_email text,
  subject text,
  snippet text,
  body_text text,
  received_at timestamptz not null default now(),
  has_attachments boolean not null default false,
  indexed_at timestamptz not null default now(),
  unique (user_id, gmail_id)
);

alter table public.emails enable row level security;

drop policy if exists "emails_all_own" on public.emails;
create policy "emails_all_own"
  on public.emails for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_emails_user_received on public.emails (user_id, received_at desc);

-- 3. Pièces jointes (PDF, images de factures)
create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email_id uuid not null references public.emails(id) on delete cascade,
  gmail_attachment_id text,
  filename text not null,
  mime_type text not null,
  size_bytes bigint default 0,
  storage_path text not null,
  extracted_text text,
  is_invoice boolean not null default false,
  extraction_status text not null default 'pending',
  created_at timestamptz not null default now()
);

alter table public.attachments enable row level security;

drop policy if exists "attachments_all_own" on public.attachments;
create policy "attachments_all_own"
  on public.attachments for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_attachments_email_id on public.attachments (email_id);
create index if not exists idx_attachments_user_id on public.attachments (user_id);

-- 4. Factures structurées
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email_id uuid not null references public.emails(id) on delete cascade,
  attachment_id uuid references public.attachments(id) on delete set null,
  supplier_name text not null,
  supplier_normalized text not null,
  invoice_number text,
  invoice_date date,
  due_date date,
  subtotal_ht numeric(12, 2),
  tax_tva numeric(12, 2),
  total_ttc numeric(12, 2),
  currency text not null default 'EUR',
  category text not null default 'Autre',
  payment_status text not null default 'a_verifier',
  summary text,
  created_at timestamptz not null default now()
);

alter table public.invoices enable row level security;

drop policy if exists "invoices_all_own" on public.invoices;
create policy "invoices_all_own"
  on public.invoices for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_invoices_user_date on public.invoices (user_id, invoice_date desc);
create index if not exists idx_invoices_supplier_norm on public.invoices (user_id, supplier_normalized);

-- 5. Lignes de produits sur les factures (suivi des prix unitaires)
create table if not exists public.invoice_line_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null,
  product_normalized text not null,
  quantity numeric(12, 3),
  unit text,
  unit_price_ht numeric(12, 4),
  total_ht numeric(12, 2),
  tax_rate numeric(5, 2)
);

alter table public.invoice_line_items enable row level security;

drop policy if exists "invoice_line_items_all_own" on public.invoice_line_items;
create policy "invoice_line_items_all_own"
  on public.invoice_line_items for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_line_items_user_prod on public.invoice_line_items (user_id, product_normalized);
create index if not exists idx_line_items_invoice_id on public.invoice_line_items (invoice_id);

-- 6. Chunks de documents pour recherche hybride (vecteurs 768 dims + FTS français)
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email_id uuid not null references public.emails(id) on delete cascade,
  attachment_id uuid references public.attachments(id) on delete cascade,
  source_type text not null,
  chunk_index int not null default 0,
  content text not null,
  embedding vector(768),
  fts tsvector generated always as (to_tsvector('french', coalesce(content, ''))) stored,
  metadata jsonb not null default '{}'::jsonb
);

alter table public.document_chunks enable row level security;

drop policy if exists "document_chunks_all_own" on public.document_chunks;
create policy "document_chunks_all_own"
  on public.document_chunks for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_chunks_user_id on public.document_chunks (user_id);
create index if not exists idx_chunks_fts on public.document_chunks using gin (fts);
create index if not exists idx_chunks_embedding_hnsw
  on public.document_chunks using hnsw (embedding vector_cosine_ops);

-- 7. Conversations et messages de l'assistant
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Nouvelle discussion',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.conversations enable row level security;

drop policy if exists "conversations_all_own" on public.conversations;
create policy "conversations_all_own"
  on public.conversations for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  sources jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.messages enable row level security;

drop policy if exists "messages_all_own" on public.messages;
create policy "messages_all_own"
  on public.messages for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at asc);

-- 8. Fonction RPC de recherche hybride (Reciprocal Rank Fusion : sémantique + FTS français)
create or replace function public.match_document_chunks(
  query_embedding vector(768),
  query_text text,
  match_user_id uuid,
  match_count int default 10
)
returns table (
  id uuid,
  email_id uuid,
  attachment_id uuid,
  source_type text,
  content text,
  metadata jsonb,
  score double precision
)
language sql
stable
security definer
set search_path = public
as $$
  with semantic as (
    select
      c.id,
      row_number() over (order by c.embedding <=> query_embedding) as rank_ix
    from public.document_chunks c
    where c.user_id = match_user_id
      and c.embedding is not null
    order by c.embedding <=> query_embedding
    limit greatest(match_count * 3, 20)
  ),
  fulltext as (
    select
      c.id,
      row_number() over (
        order by ts_rank_cd(c.fts, websearch_to_tsquery('french', coalesce(query_text, ''))) desc
      ) as rank_ix
    from public.document_chunks c
    where c.user_id = match_user_id
      and coalesce(trim(query_text), '') <> ''
      and c.fts @@ websearch_to_tsquery('french', query_text)
    limit greatest(match_count * 3, 20)
  ),
  combined as (
    select
      coalesce(s.id, f.id) as id,
      coalesce(1.0 / (60.0 + s.rank_ix), 0.0) + coalesce(1.5 / (60.0 + f.rank_ix), 0.0) as rrf_score
    from semantic s
    full outer join fulltext f on s.id = f.id
  )
  select
    c.id,
    c.email_id,
    c.attachment_id,
    c.source_type,
    c.content,
    c.metadata,
    combined.rrf_score::double precision as score
  from combined
  join public.document_chunks c on c.id = combined.id
  where c.user_id = match_user_id
  order by combined.rrf_score desc
  limit match_count;
$$;

-- 9. Bucket Storage privé "attachments" et politiques RLS
insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', false)
on conflict (id) do nothing;

drop policy if exists "attachments_bucket_select_own" on storage.objects;
create policy "attachments_bucket_select_own"
  on storage.objects for select
  using (
    bucket_id = 'attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "attachments_bucket_insert_own" on storage.objects;
create policy "attachments_bucket_insert_own"
  on storage.objects for insert
  with check (
    bucket_id = 'attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "attachments_bucket_update_own" on storage.objects;
create policy "attachments_bucket_update_own"
  on storage.objects for update
  using (
    bucket_id = 'attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "attachments_bucket_delete_own" on storage.objects;
create policy "attachments_bucket_delete_own"
  on storage.objects for delete
  using (
    bucket_id = 'attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- 10. Privilèges PostgREST pour authenticated et service_role
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on
  public.user_connections,
  public.emails,
  public.attachments,
  public.invoices,
  public.invoice_line_items,
  public.document_chunks,
  public.conversations,
  public.messages
to authenticated, service_role;

grant execute on function public.match_document_chunks(vector, text, uuid, int)
to authenticated, service_role;
