create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.document_delete_tokens (
  document_id uuid primary key,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

alter table private.document_delete_tokens enable row level security;
revoke all on table private.document_delete_tokens from public, anon, authenticated, service_role;

create or replace function public.store_document_delete_token(
  p_document_id uuid,
  p_token_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the upload service can store deletion access';
  end if;
  if p_document_id is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid deletion access';
  end if;

  insert into private.document_delete_tokens (document_id, token_hash)
  values (p_document_id, p_token_hash);
end;
$$;

create or replace function public.check_document_delete_token(
  p_document_id uuid,
  p_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the upload service can verify deletion access';
  end if;
  if p_document_id is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  return exists (
    select 1
      from private.document_delete_tokens as token
     where token.document_id = p_document_id
       and token.token_hash = p_token_hash
  );
end;
$$;

create or replace function public.finish_document_deletion(
  p_document_id uuid,
  p_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the upload service can delete shared PDFs';
  end if;
  if p_document_id is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  delete from private.document_delete_tokens as token
   where token.document_id = p_document_id
     and token.token_hash = p_token_hash;
  if not found then
    return false;
  end if;

  delete from public.documents as document
   where document.id = p_document_id;
  return true;
end;
$$;

revoke all on function public.store_document_delete_token(uuid, text) from public, anon, authenticated;
revoke all on function public.check_document_delete_token(uuid, text) from public, anon, authenticated;
revoke all on function public.finish_document_deletion(uuid, text) from public, anon, authenticated;
grant execute on function public.store_document_delete_token(uuid, text) to service_role;
grant execute on function public.check_document_delete_token(uuid, text) to service_role;
grant execute on function public.finish_document_deletion(uuid, text) to service_role;
