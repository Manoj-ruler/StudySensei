-- Serialize replacements per skill. Any failed insert rolls back the entire change.
create function public.refresh_study_roadmap(p_skill uuid, p_markdown text, p_tasks jsonb)
returns integer language plpgsql security invoker set search_path = ''
as $$
declare
    owner_id uuid := auth.uid();
    item record;
    matched uuid;
    retained uuid[] := '{}';
    n integer;
    last_phase integer;
begin
    perform 1 from public.skills where id = p_skill and user_id = owner_id for update;
    if not found then raise exception 'Skill not found'; end if;
    if p_tasks is null or jsonb_typeof(p_tasks) <> 'array'
       or jsonb_array_length(p_tasks) not between 1 and 36 or nullif(trim(p_markdown),'') is null then
        raise exception 'Invalid roadmap';
    end if;
    perform 1 from public.learning_tasks where skill_id = p_skill and user_id = owner_id for update;
    delete from public.learning_tasks
    where skill_id = p_skill and user_id = owner_id and auto_generated
      and status in ('todo','locked') and coalesce(progress_percentage,0) = 0;

    for item in select * from jsonb_to_recordset(p_tasks) as x(
        title text, description text, task_type text, phase integer,
        phase_name text, topic text, "position" integer)
    loop
        if nullif(trim(item.title),'') is null or item.phase not between 1 and 6 then
            raise exception 'Invalid task';
        end if;
        select id into matched from public.learning_tasks
        where skill_id = p_skill and user_id = owner_id and auto_generated
          and not (id = any(retained)) and task_type = item.task_type
          and lower(trim(title)) = lower(trim(item.title))
        order by progress_percentage desc nulls last, id limit 1;
        if matched is null then
            insert into public.learning_tasks(skill_id,user_id,title,description,task_type,
                phase,phase_name,topic,"position",verification_method,status,unlocked,auto_generated)
            values(p_skill,owner_id,item.title,item.description,item.task_type,
                item.phase,item.phase_name,item.topic,item."position",'manual','todo',true,true)
            returning id into matched;
        else
            update public.learning_tasks set phase=item.phase, phase_name=item.phase_name,
                "position"=item."position", topic=item.topic where id=matched;
        end if;
        retained := array_append(retained, matched);
        last_phase := greatest(last_phase,item.phase);
    end loop;

    -- Even when the model renames or drops a topic, keep the original work and its logs.
    update public.learning_tasks set phase=last_phase+1, phase_name='Previous progress',
        "position"=1000 + least(999,greatest(0,"position" % 1000))
    where skill_id=p_skill and user_id=owner_id and auto_generated and not (id=any(retained));
    update public.skills set roadmap=p_markdown where id=p_skill and user_id=owner_id;
    select count(*) into n from public.learning_tasks where skill_id=p_skill and user_id=owner_id;
    return n;
end;
$$;
revoke all on function public.refresh_study_roadmap(uuid,text,jsonb) from public,anon;
grant execute on function public.refresh_study_roadmap(uuid,text,jsonb) to authenticated;
