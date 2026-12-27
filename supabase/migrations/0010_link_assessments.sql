begin;
alter table public.quizzes add column task_id uuid references public.learning_tasks on delete set null,
 add column topic text, add column difficulty text;
alter table public.coding_questions add column task_id uuid references public.learning_tasks on delete set null,
 add column topic text;
create index quiz_topic_history on public.quizzes(skill_id,topic,completed_at desc) where status='completed';
create index coding_task_history on public.coding_questions(task_id,created_at desc);

-- Persist the parent and all children together, returning only the public projection.
create function public.store_assessment(p_owner uuid,p_skill uuid,p_task uuid,p_kind text,
  p_topic text,p_level text,p_title text,p_description text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare parent uuid; questions jsonb; target public.learning_tasks;
begin
  perform 1 from public.skills where id=p_skill and user_id=p_owner for share;
  if not found or coalesce(jsonb_array_length(p_items),0)<1 then raise exception 'Invalid assessment'; end if;
  if p_task is not null then
    select * into strict target from public.learning_tasks where id=p_task and skill_id=p_skill
      and user_id=p_owner and task_type=p_kind for share;
    if not target.unlocked then raise exception 'Task locked'; end if;
  end if;
  if p_kind='quiz' then
    insert into public.quizzes(user_id,skill_id,total_questions,task_id,topic,difficulty)
      values(p_owner,p_skill,jsonb_array_length(p_items),p_task,p_topic,p_level) returning id into parent;
    insert into public.quiz_questions(quiz_id,skill_id,question,options,correct_answer,explanation,"position")
      select parent,p_skill,trim(b->>'question'),b->'options',(b->>'correct_answer')::int,trim(b->>'explanation'),ord
      from jsonb_array_elements(p_items) with ordinality as x(b,ord);
    select jsonb_agg(jsonb_build_object('id',id,'question',question,'options',options) order by "position")
      into questions from public.quiz_questions where quiz_id=parent;
    return jsonb_build_object('quiz_id',parent,'questions',questions);
  elsif p_kind='challenge' then
    insert into public.coding_questions(skill_id,title,description,difficulty,task_id,topic)
      values(p_skill,p_title,p_description,p_level,p_task,p_topic) returning id into parent;
    insert into public.test_cases(question_id,input,expected_output,is_hidden,"position")
      select parent,b->>'input',b->>'expected_output',(b->>'is_hidden')::boolean,ord
      from jsonb_array_elements(p_items) with ordinality as x(b,ord);
    return jsonb_build_object('id',parent,'title',p_title,'description',p_description,'difficulty',p_level);
  end if;
  raise exception 'Unknown assessment';
end $$;
revoke execute on function public.store_assessment from public,anon,authenticated;
grant execute on function public.store_assessment to service_role;

create function public.complete_assessment() returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid; skill uuid;
begin
 if tg_table_name='quizzes' then
   if new.score*5 < new.total_questions*4 or new.score is null then return new; end if;
   target:=new.task_id; skill:=new.skill_id;
 else
   select q.task_id,q.skill_id into target,skill from public.coding_questions q where q.id=new.question_id;
 end if;
 update public.learning_tasks set status='done',progress_percentage=100,updated_at=now()
 where id=target and skill_id=skill and user_id=new.user_id;
 return new;
end $$;
create trigger complete_quiz after update of status on public.quizzes for each row
 when (new.status='completed' and old.status is distinct from new.status) execute function public.complete_assessment();
create trigger complete_challenge after insert on public.code_submissions for each row
 when (new.status='passed') execute function public.complete_assessment();
commit;
