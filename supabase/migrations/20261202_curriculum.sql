-- Curriculum: for each shared space, four seasons of lectures for two people.
-- Apply after 20261019_member_task_duplication.sql. Repeatable.
-- Approved people read the table directly; every change goes through the two
-- functions below, which check membership and record who changed it.
begin;
create table if not exists public.curriculum_people (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  slot smallint not null check (slot in (0, 1)),
  name text not null check (char_length(name) between 1 and 20 and name = btrim(name)),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, slot)
);
create table if not exists public.curriculum_cells (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  season smallint not null check (season between 1 and 4),
  subject text not null check (subject in (
    '비문학','문학','화작문','대수','미적','확통','영어','한국사','통합사회','통합과학'
  )),
  slot smallint not null check (slot in (0, 1)),
  course text not null check (char_length(course) between 1 and 300),
  lectures smallint check (lectures is null or lectures between 0 and 999),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, season, subject, slot)
);

alter table public.curriculum_people enable row level security;
alter table public.curriculum_cells enable row level security;
revoke all on public.curriculum_people, public.curriculum_cells from public, anon, authenticated;
grant select on public.curriculum_people, public.curriculum_cells to authenticated;
drop policy if exists curriculum_people_read on public.curriculum_people;
drop policy if exists curriculum_cells_read on public.curriculum_cells;
create policy curriculum_people_read on public.curriculum_people for select to authenticated
  using (private.is_workspace_member(workspace_id));
create policy curriculum_cells_read on public.curriculum_cells for select to authenticated
  using (private.is_workspace_member(workspace_id));

-- An empty course clears the cell; lectures are kept only beside a course.
create or replace function public.set_curriculum_cell(
  p_workspace_id uuid, p_season smallint, p_subject text, p_slot smallint,
  p_course text, p_lectures smallint default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_course text := btrim(coalesce(p_course, ''));
begin
  perform private.require_confirmed_member(p_workspace_id);
  if v_course = '' then
    delete from public.curriculum_cells
      where workspace_id = p_workspace_id and season = p_season and subject = p_subject and slot = p_slot;
    return;
  end if;
  insert into public.curriculum_cells(workspace_id, season, subject, slot, course, lectures, updated_by, updated_at)
    values (p_workspace_id, p_season, p_subject, p_slot, v_course, p_lectures, auth.uid(), now())
  on conflict (workspace_id, season, subject, slot) do update
    set course = excluded.course, lectures = excluded.lectures,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end; $$;

create or replace function public.set_curriculum_name(
  p_workspace_id uuid, p_slot smallint, p_name text
) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
  perform private.require_confirmed_member(p_workspace_id);
  insert into public.curriculum_people(workspace_id, slot, name, updated_by, updated_at)
    values (p_workspace_id, p_slot, v_name, auth.uid(), now())
  on conflict (workspace_id, slot) do update
    set name = excluded.name, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
end; $$;

revoke all on function public.set_curriculum_cell(uuid, smallint, text, smallint, text, smallint),
  public.set_curriculum_name(uuid, smallint, text) from public, anon, authenticated;
grant execute on function public.set_curriculum_cell(uuid, smallint, text, smallint, text, smallint),
  public.set_curriculum_name(uuid, smallint, text) to authenticated;

-- Add the curriculum to the encrypted daily server backup, keeping the
-- movement history that 20261017_recoverable_member_actions.sql added.
do $do$ begin
  if to_regprocedure('private.create_planner_backup_snapshot_v1()') is not null
    and to_regclass('public.task_change_history') is not null then
    execute $f$
      create or replace function public.create_planner_backup_snapshot() returns jsonb
      language plpgsql security definer set search_path='' as $b$
      declare payload jsonb;
      begin
        if auth.role() is distinct from 'service_role' then raise exception 'Server backup credentials required' using errcode='42501'; end if;
        payload := private.create_planner_backup_snapshot_v1();
        payload := jsonb_set(payload,'{tables,task_change_history}',coalesce((select jsonb_agg(to_jsonb(x)) from public.task_change_history x),'[]'::jsonb));
        payload := jsonb_set(payload,'{tables,curriculum_people}',coalesce((select jsonb_agg(to_jsonb(x)) from public.curriculum_people x),'[]'::jsonb));
        return jsonb_set(payload,'{tables,curriculum_cells}',coalesce((select jsonb_agg(to_jsonb(x)) from public.curriculum_cells x),'[]'::jsonb));
      end; $b$
    $f$;
    revoke all on function public.create_planner_backup_snapshot() from public, anon, authenticated, service_role;
    grant execute on function public.create_planner_backup_snapshot() to service_role;
  end if;
end $do$;
notify pgrst, 'reload schema';
commit;
