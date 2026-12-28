insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdfs', 'pdfs', true, 26214400, array['application/pdf'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.documents (
  id uuid primary key,
  title text not null check (char_length(title) between 1 and 120),
  file_name text not null check (char_length(file_name) between 1 and 255),
  file_size bigint not null check (file_size between 1 and 26214400),
  created_at timestamptz not null default now()
);

alter table public.documents enable row level security;

revoke all on table public.documents from anon, authenticated;
grant select on table public.documents to anon, authenticated;

drop policy if exists "Anyone can read shared PDF objects" on storage.objects;
create policy "Anyone can read shared PDF objects"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'pdfs');

drop policy if exists "Public can read document metadata" on public.documents;
create policy "Public can read document metadata"
on public.documents for select
to anon, authenticated
using (true);

create or replace function public.publish_document(
  p_id uuid,
  p_title text,
  p_file_name text,
  p_file_size bigint
)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  stored_size bigint;
  result public.documents;
begin
  if auth.role() is distinct from 'anon' then
    raise exception 'Only public uploads can be published';
  end if;
  if p_id is null
    or p_title is null
    or char_length(btrim(p_title)) not between 1 and 120
    or p_file_name is null
    or char_length(p_file_name) not between 1 and 255
    or right(lower(p_file_name), 4) <> '.pdf'
    or p_file_size is null
    or p_file_size not between 1 and 26214400 then
    raise exception 'Invalid PDF metadata';
  end if;

  select nullif(obj.metadata ->> 'size', '')::bigint
    into stored_size
    from storage.objects as obj
   where obj.bucket_id = 'pdfs'
     and obj.name = p_id::text || '.pdf'
     and obj.metadata ->> 'mimetype' = 'application/pdf';

  if stored_size is null or stored_size <> p_file_size then
    raise exception 'The uploaded PDF could not be verified';
  end if;

  insert into public.documents (id, title, file_name, file_size)
  values (p_id, btrim(p_title), p_file_name, p_file_size)
  returning * into result;
  return result;
end;
$$;

revoke all on function public.publish_document(uuid, text, text, bigint) from public;
grant execute on function public.publish_document(uuid, text, text, bigint) to anon;
