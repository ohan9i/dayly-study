import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, type Planner } from './planner';

// Four seasons of lectures for two people, shared inside one planner space.
export const SEASONS = [1, 2, 3, 4] as const;
export type Season = (typeof SEASONS)[number];
export type Slot = 0 | 1;
// A subject that opens a new group (국어, 수학, 영어, 한국사, 탐구) draws a firmer line above it.
export const SUBJECTS: { name: string; group?: true }[] = [
  { name: '비문학', group: true },
  { name: '문학' },
  { name: '화작문' },
  { name: '대수', group: true },
  { name: '미적' },
  { name: '확통' },
  { name: '영어', group: true },
  { name: '한국사', group: true },
  { name: '통합사회', group: true },
  { name: '통합과학' },
];
export const DEFAULT_NAMES: [string, string] = ['찌', '옹'];
export const MAX_COURSE = 300;
export const MAX_NAME = 20;

export type CurriculumCell = { course: string; lectures: number | null };
export type CurriculumData = { names: [string, string]; cells: Record<string, CurriculumCell> };
export const cellKey = (season: number, subject: string, slot: number) =>
  `${season}|${subject}|${slot}`;
export const emptyCurriculum = (): CurriculumData => ({ names: [...DEFAULT_NAMES], cells: {} });

/** Trims each line, drops blank lines and keeps the line breaks people typed. */
export function cleanCourse(value: string) {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_COURSE);
}
/** Lectures are a whole number below 1000, or nothing. */
export function readLectures(value: string): number | null {
  const digits = value.replace(/\D/g, '').slice(0, 3);
  return digits ? Number(digits) : null;
}
export function applyCell(
  data: CurriculumData,
  season: number,
  subject: string,
  slot: number,
  course: string,
  lectures: number | null,
): CurriculumData {
  const cells = { ...data.cells };
  const key = cellKey(season, subject, slot);
  const clean = cleanCourse(course);
  if (clean) cells[key] = { course: clean, lectures };
  else delete cells[key];
  return { ...data, cells };
}

const LOCAL_KEY = 'dayly.curriculum.local';
function readLocalCurriculum(): CurriculumData {
  try {
    const value = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null');
    if (!value || typeof value !== 'object') return emptyCurriculum();
    const names: [string, string] = [...DEFAULT_NAMES];
    if (Array.isArray(value.names))
      value.names.slice(0, 2).forEach((name: unknown, i: number) => {
        if (typeof name === 'string' && name.trim()) names[i] = name.trim().slice(0, MAX_NAME);
      });
    const cells: Record<string, CurriculumCell> = {};
    for (const [key, cell] of Object.entries(value.cells || {})) {
      const { course, lectures } = (cell || {}) as Partial<CurriculumCell>;
      if (typeof course === 'string' && cleanCourse(course))
        cells[key] = {
          course: cleanCourse(course),
          lectures:
            typeof lectures === 'number' && lectures >= 0 && lectures < 1000 ? lectures : null,
        };
    }
    return { names, cells };
  } catch {
    return emptyCurriculum();
  }
}
function writeLocalCurriculum(data: CurriculumData) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(data));
  } catch {
    // Private browsing may refuse storage; the screen keeps working for this visit.
  }
}

type Status = 'loading' | 'ready' | 'missing' | 'error';
const MISSING = ['PGRST202', 'PGRST205', '42P01', '42883'];
function message(cause: unknown) {
  const { code } = (cause || {}) as { code?: string };
  if (code === '42501') return '이 공간의 커리큘럼을 고칠 권한을 확인하지 못했어요.';
  if (MISSING.includes(code || ''))
    return '커리큘럼을 저장할 서버 준비가 아직이에요. 관리자에게 데이터베이스 설정을 요청해 주세요.';
  return '커리큘럼을 저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.';
}

export function useCurriculum(planner: Planner, active: boolean) {
  const userId =
    supabase && planner.session && !planner.passwordRecovery ? planner.session.user.id : null;
  // Both people read and write one table: the space they share, chosen by the
  // server so each of them lands on the same one whatever space is open now.
  // Before that server function exists, the open space is used.
  const [shared, setShared] = useState<{ user: string; id: string | null } | null>(null);
  const resolved = Boolean(userId && shared?.user === userId);
  const spaceId: string | null | undefined = !userId
    ? null
    : resolved
      ? shared!.id || planner.workspace?.id || null
      : undefined;
  useEffect(() => {
    if (!active || !userId || resolved) return;
    let live = true;
    void Promise.resolve(supabase!.rpc('curriculum_space')).then(
      ({ data, error }) => {
        if (live) setShared({ user: userId, id: error || typeof data !== 'string' ? null : data });
      },
      () => {
        if (live) setShared({ user: userId, id: null });
      },
    );
    return () => {
      live = false;
    };
  }, [active, userId, resolved]);
  const [data, setData] = useState<CurriculumData>(() =>
    spaceId === null ? readLocalCurriculum() : emptyCurriculum(),
  );
  const [status, setStatus] = useState<Status>(spaceId === null ? 'ready' : 'loading');
  const [error, setError] = useState('');
  const token = useRef(0);
  const pending = useRef(0);

  const load = useCallback(
    async (quiet = false) => {
      const run = ++token.current;
      if (spaceId === undefined) {
        setStatus('loading');
        return;
      }
      if (!spaceId) {
        setData(readLocalCurriculum());
        setStatus('ready');
        return;
      }
      if (!quiet) {
        setStatus('loading');
        setData(emptyCurriculum());
      }
      const [cells, people] = await Promise.all([
        supabase!
          .from('curriculum_cells')
          .select('season,subject,slot,course,lectures')
          .eq('workspace_id', spaceId),
        supabase!.from('curriculum_people').select('slot,name').eq('workspace_id', spaceId),
      ]);
      // A newer load or a save in flight owns the screen.
      if (run !== token.current || pending.current) return;
      const failure = cells.error || people.error;
      if (failure) {
        setStatus(MISSING.includes(failure.code || '') ? 'missing' : 'error');
        if (!quiet) setData(emptyCurriculum());
        return;
      }
      const next = emptyCurriculum();
      for (const row of people.data || [])
        if (row.slot === 0 || row.slot === 1) next.names[row.slot] = row.name;
      for (const row of cells.data || [])
        next.cells[cellKey(row.season, row.subject, row.slot)] = {
          course: row.course,
          lectures: row.lectures,
        };
      setData(next);
      setStatus('ready');
    },
    [spaceId],
  );

  // Read the server only while the curriculum is on screen, so other screens
  // keep their quiet refresh behaviour.
  const loadedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    void load(loadedFor.current === spaceId);
    loadedFor.current = spaceId;
    if (!spaceId) return;
    // The other person may have changed the table while this tab was away.
    const again = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [load, spaceId, active]);

  const commit = useCallback(
    async (next: CurriculumData, previous: CurriculumData, send: () => PromiseLike<unknown>) => {
      setData(next);
      setError('');
      if (!spaceId) {
        writeLocalCurriculum(next);
        return;
      }
      pending.current++;
      try {
        const result = (await send()) as { error: { code?: string } | null };
        if (result.error) throw result.error;
      } catch (cause) {
        setData(previous);
        setError(message(cause));
      } finally {
        pending.current--;
      }
    },
    [spaceId],
  );

  const saveCell = useCallback(
    (season: number, subject: string, slot: Slot, course: string, lectures: number | null) => {
      const previous = data;
      const current = data.cells[cellKey(season, subject, slot)];
      const clean = cleanCourse(course);
      const kept = clean ? lectures : null;
      if ((current?.course || '') === clean && (current?.lectures ?? null) === kept) return;
      return commit(applyCell(data, season, subject, slot, clean, kept), previous, () =>
        supabase!.rpc('set_curriculum_cell', {
          p_workspace_id: spaceId,
          p_season: season,
          p_subject: subject,
          p_slot: slot,
          p_course: clean,
          p_lectures: kept,
        }),
      );
    },
    [commit, data, spaceId],
  );

  const saveName = useCallback(
    (slot: Slot, name: string) => {
      const clean = name.trim().slice(0, MAX_NAME);
      if (!clean || clean === data.names[slot]) return;
      const names: [string, string] = [...data.names];
      names[slot] = clean;
      return commit({ ...data, names }, data, () =>
        supabase!.rpc('set_curriculum_name', {
          p_workspace_id: spaceId,
          p_slot: slot,
          p_name: clean,
        }),
      );
    },
    [commit, data, spaceId],
  );

  return {
    data,
    status,
    error,
    clearError: () => setError(''),
    editable: status === 'ready',
    saveCell,
    saveName,
    reload: () => load(),
  };
}
export type Curriculum = ReturnType<typeof useCurriculum>;
