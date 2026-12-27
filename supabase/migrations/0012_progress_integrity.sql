begin;
-- The new store_assessment RPC is the sole writer of assessment inputs.
revoke insert on public.quizzes,public.quiz_questions from anon,authenticated;
revoke insert,update,delete on public.learning_tasks from anon,authenticated;
grant update(status,progress_percentage) on public.learning_tasks to authenticated;
create policy manual_progress on public.learning_tasks as restrictive for update to authenticated
  using (task_type not in ('quiz','challenge'))
  with check (task_type not in ('quiz','challenge'));

-- Workers can only process paths inside the owner's folder, and only for
-- documents attached to a skill that belongs to that owner.
create policy document_skill on public.documents as restrictive for insert to authenticated
  with check (status='processing' and skill_id in (select id from public.skills where user_id=auth.uid())
    and storage_path like auth.uid()::text || '/' || skill_id::text || '/%');
revoke update on public.documents from anon,authenticated;
grant update(status,error_message) on public.documents to authenticated;
create policy document_retry on public.documents as restrictive for update to authenticated
  with check (status='processing' and skill_id in (select id from public.skills where user_id=auth.uid()));
revoke insert,update,delete on public.document_chunks from anon,authenticated;
commit;
