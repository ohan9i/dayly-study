-- 2026-12-06: approved members of a shared space can edit every plan in it.
-- Copies and plans brought from another date keep their author, so the
-- author-or-owner rule locked the other participant out. Checks, moves,
-- deletes and copies were already open to confirmed members; this opens the
-- title, date and detail-item edit as well. Re-runnable.
begin;

drop policy if exists tasks_edit on public.tasks;
create policy tasks_edit on public.tasks for update to authenticated
  using (private.is_workspace_member(workspace_id))
  with check (private.is_workspace_member(workspace_id));

create or replace function public.update_task_content(p_task_id uuid,p_workspace_id uuid,
  p_title text,p_date date,p_items jsonb,p_request_id uuid default null)
returns public.tasks language plpgsql security definer set search_path = '' as $$
declare t public.tasks; p jsonb; items jsonb := '[]'; item jsonb; previous jsonb; done boolean;
begin
  perform private.require_confirmed_member(p_workspace_id);
  select * into t from public.tasks where id=p_task_id and workspace_id=p_workspace_id for update;
  if not found then raise exception 'Task was moved or deleted'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or exists(select 1 from jsonb_array_elements(p_items) x
    where jsonb_typeof(x->'id') is distinct from 'string' or coalesce(x->>'id','')='' or
      jsonb_typeof(x->'text') is distinct from 'string' or btrim(x->>'text')='') or
    (select count(*) <> count(distinct x->>'id') from jsonb_array_elements(p_items) x) then
    raise exception 'Invalid detail items'; end if;
  p := private.task_progress(t);
  for item in select value from jsonb_array_elements(p_items) loop
    select x into previous from jsonb_array_elements(p->'items') x where x->>'id'=item->>'id';
    item := jsonb_build_object('id',item->>'id','text',btrim(item->>'text'),'completed',
      coalesce((previous->>'completed')::boolean,false),'completedBy',previous->'completedBy','completedAt',previous->'completedAt');
    items := items || jsonb_build_array(item);
  end loop;
  done := case when jsonb_array_length(items)=0 then (p->>'completed')::boolean
    else not exists(select 1 from jsonb_array_elements(items) x where not (x->>'completed')::boolean) end;
  if (p->>'completed')::boolean is distinct from done then
    p := p || jsonb_build_object('completedBy',case when done then auth.uid() end,'completedAt',case when done then clock_timestamp() end);
  end if;
  p := p || jsonb_build_object('items',items,'completed',done);
  perform set_config('dayly.request_id',coalesce(p_request_id::text,''),true);
  update public.tasks set title=p_title,date=p_date,details='dayly:progress:v1:' || p::text,
    detail_items=array(select x->>'text' from jsonb_array_elements(items) x) where id=t.id returning * into t;
  if done then
    insert into public.task_completions(task_id,workspace_id,completed_by,completed_at)
      values(t.id,t.workspace_id,coalesce((p->>'completedBy')::uuid,auth.uid()),coalesce((p->>'completedAt')::timestamptz,clock_timestamp()))
      on conflict(task_id) do nothing;
  else delete from public.task_completions where task_id=t.id; end if;
  return t;
end; $$;

revoke all on function public.update_task_content(uuid,uuid,text,date,jsonb,uuid) from public,anon;
grant execute on function public.update_task_content(uuid,uuid,text,date,jsonb,uuid) to authenticated;

commit;
