begin;
-- Only the server worker owns leases and storage cleanup. One row per document.
create table public.document_jobs (
  document_id uuid primary key references public.documents on delete cascade,
  lease uuid, available_at timestamptz not null default now(),
  attempts int not null default 0, cursor_index int not null default 0,
  fingerprint text
);
create table public.file_cleanup (
  path text primary key, queued_at timestamptz not null default now()
);
alter table public.document_jobs enable row level security;
alter table public.file_cleanup enable row level security;
revoke all on public.document_jobs, public.file_cleanup from public, anon, authenticated;
grant select,delete,update on public.file_cleanup to service_role;

create function public.queue_document_work() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    if old.storage_path like old.user_id::text || '/%' and old.storage_path not like '%..%' then
      insert into public.file_cleanup(path) values(old.storage_path) on conflict do nothing;
    end if;
    return old;
  end if;
  if new.status='processing' then
    insert into public.document_jobs(document_id) values(new.id) on conflict do nothing;
  else
    delete from public.document_jobs where document_id=new.id;
  end if;
  return new;
end $$;
create trigger document_work after insert or delete or update of status on public.documents
for each row execute function public.queue_document_work();
insert into public.document_jobs(document_id) select id from public.documents where status='processing';

create function public.claim_document(p_id uuid default null)
returns table(id uuid, token uuid, start_index int, digest text, attempt int,
  filename text, storage_path text, user_id uuid, skill_id uuid)
language sql security definer set search_path='' as $$
  with candidate as (
    select j.document_id from public.document_jobs j
    where (p_id is null or j.document_id=p_id) and j.available_at<=now()
    order by j.available_at limit 1 for update skip locked
  ), claimed as (
    update public.document_jobs j set lease=gen_random_uuid(), attempts=j.attempts+1,
      available_at=now()+interval '310 seconds'
    from candidate c where j.document_id=c.document_id returning j.*
  )
  select d.id,c.lease,c.cursor_index,c.fingerprint,c.attempts,d.filename,d.storage_path,d.user_id,d.skill_id
  from claimed c join public.documents d on d.id=c.document_id where d.status='processing'
$$;

-- Publish a batch and advance the checkpoint in one transaction. A stale worker
-- cannot overwrite a newer lease or resurrect a deleted document.
create function public.checkpoint_document(p_id uuid,p_token uuid,p_batch jsonb,p_digest text,
  p_pages int,p_done boolean,p_failure text default null,p_retry boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.document_jobs; owner_id uuid;
begin
  select user_id into owner_id from public.documents where id=p_id and status='processing' for update;
  if not found then return false; end if;
  select * into j from public.document_jobs where document_id=p_id and lease=p_token for update;
  if not found then return false; end if;
  if p_retry and j.attempts<4 then
    update public.document_jobs set available_at=now()+interval '1 minute',lease=null where document_id=p_id;
    return false;
  end if;
  if p_failure is not null then
    delete from public.document_chunks where document_id=p_id;
    update public.documents set status='failed',error_message=p_failure where id=p_id;
    return false;
  end if;
  if j.cursor_index=0 then delete from public.document_chunks where document_id=p_id;
  elsif j.fingerprint is distinct from p_digest then raise exception 'Source changed'; end if;
  if jsonb_array_length(p_batch)=0 then raise exception 'Empty batch'; end if;
  insert into public.document_chunks(document_id,user_id,content,chunk_index,page_number,embedding)
    select p_id,owner_id,b->>'content',j.cursor_index+ord-1,(b->>'page')::int,(b->>'vector')::public.vector
    from jsonb_array_elements(p_batch) with ordinality as x(b,ord);
  if p_done then
    update public.documents set status='ready',page_count=p_pages,error_message=null where id=p_id;
  else
    update public.document_jobs set lease=null,available_at=now(),attempts=0,
      cursor_index=j.cursor_index+jsonb_array_length(p_batch),fingerprint=p_digest where document_id=p_id;
  end if;
  return true;
end $$;
revoke execute on function public.claim_document(uuid),public.checkpoint_document(uuid,uuid,jsonb,text,int,boolean,text,boolean) from public,anon,authenticated;
grant execute on function public.claim_document(uuid),public.checkpoint_document(uuid,uuid,jsonb,text,int,boolean,text,boolean) to service_role;

-- Sample across the full length of every ready source before applying budgets.
create function public.study_excerpts(p_skill uuid,p_docs uuid[],p_budget int)
returns table(document_id uuid,filename text,page_number int,content text)
language sql stable security invoker set search_path='' as $$
  with ranked as (
    select c.document_id,d.filename,c.page_number,c.content,
      row_number() over(partition by c.document_id order by c.chunk_index) rn,
      count(*) over(partition by c.document_id) n
    from public.document_chunks c join public.documents d on d.id=c.document_id
    where d.skill_id=p_skill and d.status='ready' and d.user_id=auth.uid()
      and c.document_id=any(p_docs)
  ), sampled as (
    select r.*,i from ranked r join generate_series(0,least(50,greatest(1,p_budget))-1) i
      on i<r.n and r.rn=1+floor(i*(r.n-1)::numeric/greatest(1,least(r.n,p_budget)-1))
  )
  select s.document_id,s.filename,s.page_number,s.content from sampled s order by s.i,s.document_id
$$;
grant execute on function public.study_excerpts(uuid,uuid[],int) to authenticated;
create or replace function public.match_chunks(
  query_embedding public.vector(768),
  p_skill_id uuid,
  match_count integer default 6,
  min_similarity double precision default 0.5
)
returns table (
  id uuid,
  document_id uuid,
  filename text,
  chunk_index integer,
  page_number integer,
  content text,
  similarity double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id,
    c.document_id,
    d.filename,
    c.chunk_index,
    c.page_number,
    c.content,
    1 - (c.embedding operator(public.<=>) query_embedding) as similarity
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where c.skill_id = p_skill_id
    and d.status = 'ready'
    and c.user_id = (select auth.uid())
    and c.embedding is not null
    and 1 - (c.embedding operator(public.<=>) query_embedding) >= min_similarity
  order by c.embedding operator(public.<=>) query_embedding
  limit least(greatest(match_count, 1), 20);
$$;
commit;
