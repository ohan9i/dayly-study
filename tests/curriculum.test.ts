import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

const OWNER = '10000000-0000-0000-0000-000000000001',
  EDITOR = '10000000-0000-0000-0000-000000000002',
  STRANGER = '10000000-0000-0000-0000-000000000003',
  UNVERIFIED = '10000000-0000-0000-0000-000000000004';
const SPACE = '20000000-0000-0000-0000-000000000001';
let db: PGlite;
async function asUser(id: string, role = 'authenticated') {
  await db.exec(`reset role; set role ${role}`);
  await db.query(
    "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",
    [id, role],
  );
}
const setCell = (subject: string, slot: number, course: string, lectures: number | null = null) =>
  db.query('select public.set_curriculum_cell($1,1::smallint,$2,$3::smallint,$4,$5::smallint)', [
    SPACE,
    subject,
    slot,
    course,
    lectures,
  ]);
const cells = async () =>
  (
    await db.query<{ subject: string; slot: number; course: string; lectures: number | null }>(
      'select subject,slot,course,lectures from public.curriculum_cells order by subject,slot',
    )
  ).rows;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to authenticated,service_role;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claim.role',true),'')$$;
    insert into auth.users values('${OWNER}','owner@example.com',now()),('${EDITOR}','editor@example.com',now()),('${STRANGER}','stranger@example.com',now()),('${UNVERIFIED}','unverified@example.com',null);
    create schema storage; grant usage on schema storage to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,unique(bucket_id,name));
    alter table storage.objects enable row level security; grant select,insert,delete on storage.objects to authenticated;`);
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  for (const file of [
    '20261005_task_files_and_personal_spaces.sql',
    '20261006_shared_checks_and_moves.sql',
    '20261012_stable_workspace_members.sql',
    '20261013_deletion_history_and_backups.sql',
    '20261017_permanent_planner_retention.sql',
    '20261017_recoverable_member_actions.sql',
    '20261019_member_task_duplication.sql',
    '20261019_compact_task_duplication.sql',
    '20261202_curriculum.sql',
    '20261202_curriculum.sql', // Dashboard retries must keep the installation.
  ])
    await db.exec(readFileSync(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
  await db.exec(`insert into public.workspaces(id,owner_id,name) values('${SPACE}','${OWNER}','Shared');
    insert into public.workspace_members(workspace_id,email) values('${SPACE}','editor@example.com'),('${SPACE}','unverified@example.com');`);
}, 60000);
afterAll(async () => {
  await db?.close();
});

test('both approved people fill, change and clear the same curriculum', async () => {
  await asUser(OWNER);
  await setCell('영어', 0, '  션티 키세이브 ', 22);
  await setCell('문학', 1, '한병훈 퀀텀점프-(수특)');
  await db.query('select public.set_curriculum_name($1,0::smallint,$2)', [SPACE, ' 찌 ']);
  await asUser(EDITOR);
  expect(await cells()).toEqual([
    { subject: '문학', slot: 1, course: '한병훈 퀀텀점프-(수특)', lectures: null },
    { subject: '영어', slot: 0, course: '션티 키세이브', lectures: 22 },
  ]);
  await setCell('영어', 0, '션티 키세이브', 24);
  await setCell('문학', 1, '   ', 30);
  expect(await cells()).toEqual([
    { subject: '영어', slot: 0, course: '션티 키세이브', lectures: 24 },
  ]);
  const people = await db.query<{ name: string }>('select name from public.curriculum_people');
  expect(people.rows).toEqual([{ name: '찌' }]);
  const changed = await db.query<{ updated_by: string }>(
    'select updated_by from public.curriculum_cells',
  );
  expect(changed.rows[0].updated_by).toBe(EDITOR);
});

test('outsiders, unconfirmed accounts and direct writes are refused', async () => {
  await asUser(STRANGER);
  expect(await cells()).toEqual([]);
  await expect(setCell('대수', 0, '남의 계획')).rejects.toThrow(/Workspace access denied/);
  await asUser(UNVERIFIED);
  await expect(setCell('대수', 0, '확인 전')).rejects.toThrow(/Workspace access denied/);
  await asUser(EDITOR);
  await expect(
    db.query(
      "insert into public.curriculum_cells(workspace_id,season,subject,slot,course,updated_by) values($1,1,'대수',0,'직접',$2)",
      [SPACE, EDITOR],
    ),
  ).rejects.toThrow(/permission denied/);
  await expect(
    db.query("update public.curriculum_cells set course='바꿈' where workspace_id=$1", [SPACE]),
  ).rejects.toThrow(/permission denied/);
  await expect(setCell('물리', 0, '없는 과목')).rejects.toThrow(/check/);
  await expect(
    db.query('select public.set_curriculum_cell($1,5::smallint,$2,0::smallint,$3)', [
      SPACE,
      '영어',
      '시즌5',
    ]),
  ).rejects.toThrow(/check/);
  await expect(
    db.query('select public.set_curriculum_name($1,0::smallint,$2)', [SPACE, '  ']),
  ).rejects.toThrow(/check/);
  await db.exec('reset role; set role anon');
  await expect(setCell('영어', 0, '익명')).rejects.toThrow(/permission denied/);
});

test('the encrypted server backup includes the curriculum', async () => {
  await asUser(OWNER, 'service_role');
  const backup = (await db.query<any>('select public.create_planner_backup_snapshot() as value'))
    .rows[0].value;
  expect(backup.tables.curriculum_cells.map((x: any) => x.course)).toEqual(['션티 키세이브']);
  expect(backup.tables.curriculum_people.map((x: any) => x.name)).toEqual(['찌']);
  expect(backup.tables.task_change_history).toEqual([]);
});

test('the shared space takes the approved member’s own table, once', async () => {
  // The member wrote in their own space before the table was shared.
  await asUser(EDITOR);
  const own = (await db.query<{ id: string }>('select public.ensure_personal_workspace() as id'))
    .rows[0].id;
  expect(own).not.toBe(SPACE);
  for (const [subject, course, lectures] of [
    ['비문학', '한병훈 퀀텀점프', null],
    ['영어', '이명학 신텍스', 40],
  ] as const)
    await db.query(
      'select public.set_curriculum_cell($1,1::smallint,$2,1::smallint,$3,$4::smallint)',
      [own, subject, course, lectures],
    );
  await db.query('select public.set_curriculum_name($1,1::smallint,$2)', [own, '옹']);
  await db.exec('reset role');
  const migration = readFileSync(
    new URL('../supabase/migrations/20261203_shared_curriculum.sql', import.meta.url),
    'utf8',
  );
  await db.exec(migration);
  await db.exec(migration);
  for (const person of [OWNER, EDITOR]) {
    await asUser(person);
    expect(
      (await db.query<{ id: string }>('select public.curriculum_space() as id')).rows[0].id,
    ).toBe(SPACE);
  }
  const shared = await db.query<{ subject: string; course: string; lectures: number | null }>(
    'select subject,course,lectures from public.curriculum_cells where workspace_id=$1 order by subject',
    [SPACE],
  );
  expect(shared.rows).toEqual([
    { subject: '비문학', course: '한병훈 퀀텀점프', lectures: null },
    { subject: '영어', course: '이명학 신텍스', lectures: 40 },
  ]);
  const names = await db.query<{ slot: number; name: string }>(
    'select slot,name from public.curriculum_people where workspace_id=$1 order by slot',
    [SPACE],
  );
  expect(names.rows).toEqual([
    { slot: 0, name: '찌' },
    { slot: 1, name: '옹' },
  ]);
  // The member's own copy stays, and what the shared table held is kept aside.
  await db.exec('reset role');
  expect(
    (await db.query('select 1 from public.curriculum_cells where workspace_id=$1', [own])).rows,
  ).toHaveLength(2);
  const kept = await db.query<{ replaced: { course: string }[] }>(
    'select replaced from private.curriculum_merges where workspace_id=$1',
    [SPACE],
  );
  expect(kept.rows[0].replaced.map((x) => x.course)).toEqual(['션티 키세이브']);
  // A stranger with only a personal space gets that space.
  await asUser(STRANGER);
  const strangerOwn = (
    await db.query<{ id: string }>('select public.ensure_personal_workspace() as id')
  ).rows[0].id;
  expect(
    (await db.query<{ id: string }>('select public.curriculum_space() as id')).rows[0].id,
  ).toBe(strangerOwn);
});
