begin;
-- One observation per completed quiz or distinct coding problem. Repeated runs
-- of the same problem cannot crowd out the rest of the learner's evidence.
create function public.topic_results(p_skill uuid)
returns table(topic text,attempts int,mastery numeric,last_attempt timestamptz,missed text[])
language sql stable security invoker set search_path='' as $$
 with evidence as (
   select coalesce(z.topic,s.title) label,z.completed_at happened,z.score::numeric/nullif(z.total_questions,0) fraction
   from public.quizzes z join public.skills s on z.skill_id=s.id
   where z.skill_id=p_skill and z.status='completed' and z.user_id=auth.uid() and z.score is not null
   union all
   select coalesce(q.topic,s.title),max(c.created_at),max(case when c.status='passed' then 1 else 0 end)
   from public.code_submissions c join public.coding_questions q on c.question_id=q.id
   join public.skills s on q.skill_id=s.id
   where q.skill_id=p_skill and c.user_id=auth.uid() and c.status in ('passed','failed')
   group by q.id,s.title
 ), recent as (
   select *,row_number() over(partition by lower(label) order by happened desc nulls last) rn from evidence
   where fraction is not null
 ), stats as (
   select min(label) label,count(*)::int n,round(avg(fraction),4) rate,max(happened) latest
   from recent where rn<=5 group by lower(label)
 )
 select st.label,st.n,st.rate,st.latest,array(
   select left(qq.question,160) from public.quiz_questions qq join public.quizzes z on z.id=qq.quiz_id
   join public.skills s on s.id=z.skill_id
   where z.skill_id=p_skill and z.user_id=auth.uid() and z.status='completed' and not qq.is_correct
     and lower(coalesce(z.topic,s.title))=lower(st.label)
   order by z.completed_at desc limit 3)
 from stats st order by st.rate,st.latest
$$;

-- Only assessment tasks gate the next phase. Manual reading and practice
-- remain available for self-study. Refresh locks after regeneration or grading.
create function public.refresh_phases() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.learning_tasks t set unlocked=not exists(
   select 1 from public.learning_tasks prev where prev.skill_id=new.skill_id and prev.user_id=new.user_id
     and prev.auto_generated and prev.phase<t.phase and prev.task_type in ('quiz','challenge')
     and prev.status is distinct from 'done'
 ) where t.skill_id=new.skill_id and t.user_id=new.user_id and t.auto_generated
     and t.task_type in ('quiz','challenge') and t.status is distinct from 'done';
 return new;
end $$;
create trigger phase_progress after insert or update of status on public.learning_tasks
for each row execute function public.refresh_phases();
update public.learning_tasks set status=status where auto_generated and task_type in ('quiz','challenge');
commit;
