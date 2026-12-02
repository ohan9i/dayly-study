-- One curriculum for the two people who share a space.
-- Apply after 20261202_curriculum.sql. Repeatable.
--
-- Until now the curriculum followed whichever space was open, so each person
-- wrote into their own space. From here the app always opens the shared space
-- (the oldest space this person can open that has an approved member), and the
-- table the approved member wrote in their own space becomes the shared one.
begin;
create or replace function public.curriculum_space() returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select w.id from public.workspaces w
      where private.is_workspace_member(w.id)
        and exists(select 1 from public.workspace_members m
                   where m.workspace_id = w.id and m.user_id is not null)
      order by w.created_at, w.id limit 1),
    (select w.id from public.workspaces w
      where w.owner_id = auth.uid() order by w.created_at, w.id limit 1)
  );
$$;
revoke all on function public.curriculum_space() from public, anon, authenticated;
grant execute on function public.curriculum_space() to authenticated;

-- Move each approved member's own table into the space they share.
-- Runs once: a shared space already marked as moved is left alone on a re-run.
create table if not exists private.curriculum_merges (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  source_id uuid not null,
  replaced jsonb not null default '[]'::jsonb,
  merged_at timestamptz not null default now()
);
revoke all on private.curriculum_merges from public, anon, authenticated;
do $$
declare target uuid; source uuid;
begin
  for target, source in
    select distinct on (m.workspace_id) m.workspace_id, own.id
    from public.workspace_members m
    join public.workspaces own on own.owner_id = m.user_id and own.id <> m.workspace_id
    where m.user_id is not null
      and exists(select 1 from public.curriculum_cells c where c.workspace_id = own.id)
      and not exists(select 1 from private.curriculum_merges x where x.workspace_id = m.workspace_id)
    order by m.workspace_id, own.created_at, own.id
  loop
    -- Keep what was in the shared table so it can be put back by hand.
    insert into private.curriculum_merges(workspace_id, source_id, replaced)
      values (target, source, coalesce((select jsonb_agg(to_jsonb(c)) from public.curriculum_cells c
                                        where c.workspace_id = target), '[]'::jsonb));
    -- MERGE_RULE: the member's table replaces the shared one.
    delete from public.curriculum_cells where workspace_id = target;
    insert into public.curriculum_cells(workspace_id, season, subject, slot, course, lectures, updated_by, updated_at)
      select target, season, subject, slot, course, lectures, updated_by, updated_at
      from public.curriculum_cells where workspace_id = source
    on conflict (workspace_id, season, subject, slot) do update
      set course = excluded.course, lectures = excluded.lectures,
          updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    insert into public.curriculum_people(workspace_id, slot, name, updated_by, updated_at)
      select target, slot, name, updated_by, updated_at
      from public.curriculum_people where workspace_id = source
    on conflict (workspace_id, slot) do update
      set name = excluded.name, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end loop;
end $$;
notify pgrst, 'reload schema';
commit;
