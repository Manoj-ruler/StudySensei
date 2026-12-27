begin;
-- Keep a snapshot so even tasks omitted by a regenerated plan retain their history.
create table public.roadmap_history (
  id uuid primary key default gen_random_uuid(),
  skill_id uuid not null references public.skills on delete cascade,
  created_at timestamptz not null default now(), roadmap text, tasks jsonb not null
);
alter table public.roadmap_history enable row level security;
revoke all on public.roadmap_history from public,anon,authenticated;
grant select on public.roadmap_history to authenticated;
create policy read_history on public.roadmap_history for select to authenticated
using (exists(select 1 from public.skills s where s.id=skill_id and s.user_id=auth.uid()));

create function public.save_plan(p_skill uuid,p_markdown text,p_tasks jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare previous text; snapshot jsonb;
begin
  select roadmap into strict previous from public.skills where id=p_skill and user_id=auth.uid() for update;
  if coalesce(jsonb_array_length(p_tasks),0) not between 1 and 36 then raise exception 'Invalid task count'; end if;
  select jsonb_agg(to_jsonb(t) order by t.position) into snapshot from public.learning_tasks t
    where skill_id=p_skill and user_id=auth.uid() and auto_generated;
  if snapshot is not null then
    insert into public.roadmap_history(skill_id,roadmap,tasks) values(p_skill,previous,snapshot);
  end if;
  delete from public.learning_tasks where skill_id=p_skill and user_id=auth.uid() and auto_generated;
  insert into public.learning_tasks(user_id,skill_id,title,description,task_type,verification_method,status,
     unlocked,progress_percentage,phase,phase_name,topic,"position",auto_generated)
  select auth.uid(),p_skill,x.title,x.description,x.task_type,
     case x.task_type when 'quiz' then 'quiz_score' when 'challenge' then 'challenge_pass' else 'manual' end,
     case when done then 'done' else 'todo' end,true,case when done then 100 else 0 end,
     x.phase,x.phase_name,x.topic,x.position,true
  from jsonb_to_recordset(p_tasks) x(title text,description text,task_type text,phase int,phase_name text,topic text,"position" int)
  cross join lateral (select exists(select 1 from jsonb_array_elements(snapshot) t
      where t->>'status'='done' and t->>'task_type'=x.task_type and lower(t->>'title')=lower(x.title)
      and lower(t->>'topic') is not distinct from lower(x.topic)) done) matched;
  update public.skills set roadmap=p_markdown where id=p_skill;
end $$;
revoke execute on function public.save_plan from public,anon;
grant execute on function public.save_plan to authenticated;

-- Serialize first-pass awards using a unique key, including historical passes.
create table public.challenge_awards (
 user_id uuid references auth.users on delete cascade,
 question_id uuid references public.coding_questions on delete cascade,
 primary key(user_id,question_id)
);
alter table public.challenge_awards enable row level security;
revoke all on public.challenge_awards from public,anon,authenticated;
insert into public.challenge_awards select distinct user_id,question_id from public.code_submissions where status='passed';
create function public.award_solution() returns trigger language plpgsql security definer set search_path='' as $$
declare skill uuid;
begin
 select s.id into strict skill from public.coding_questions q join public.skills s on s.id=q.skill_id
 where q.id=new.question_id and s.user_id=new.user_id;
 insert into public.challenge_awards values(new.user_id,new.question_id) on conflict do nothing;
 if found then
   insert into public.progress_metrics(user_id,skill_id,activity_type,score,max_score,metadata)
   values(new.user_id,skill,'code',new.passed_tests,new.total_tests,
     jsonb_build_object('question_id',new.question_id,'language',new.language));
 end if;
 return new;
end $$;
create trigger award_solution after insert on public.code_submissions
for each row when (new.status='passed') execute function public.award_solution();

-- Aggregation happens before PostgREST's row limit.
create function public.skill_summary(p_skill uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
   'total_quizzes',count(*),'combined_avg_score',sum(score)::numeric/nullif(sum(total_questions),0),
   'code_challenges_solved',(select count(distinct c.question_id) from public.code_submissions c
     join public.coding_questions q on q.id=c.question_id where q.skill_id=p_skill and c.status='passed'),
   'roadmap_tasks_done',(select count(*) from public.learning_tasks where skill_id=p_skill and status='done'),
   'roadmap_tasks_total',(select count(*) from public.learning_tasks where skill_id=p_skill),
   'documents_ready',(select count(*) from public.documents where skill_id=p_skill and status='ready'),
   'documents_total',(select count(*) from public.documents where skill_id=p_skill),
   'questions_asked',(select count(*) from public.messages m join public.chats c on c.id=m.chat_id
     where c.skill_id=p_skill and m.role='user'))
 from public.quizzes where skill_id=p_skill and status='completed'
 having exists(select 1 from public.skills where id=p_skill and user_id=auth.uid())
$$;
commit;
