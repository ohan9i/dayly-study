import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { Pencil } from 'lucide-react';
import {
  SEASONS,
  SUBJECTS,
  cellKey,
  readLectures,
  MAX_COURSE,
  MAX_NAME,
  type Curriculum,
  type Slot,
} from './curriculum';
import './Curriculum.css';

type Editing = { subject: string; slot: Slot } | null;
const SLOTS: Slot[] = [0, 1];

// Height follows the text so a long course name is never cut off.
function grow(area: HTMLTextAreaElement | null) {
  if (!area) return;
  area.style.height = 'auto';
  area.style.height = `${area.scrollHeight}px`;
}
// Korean input finishes a syllable with Enter; that Enter must not save.
const composing = (event: KeyboardEvent) =>
  event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;

export default function CurriculumBoard({ curriculum }: { curriculum: Curriculum }) {
  const { data, editable } = curriculum;
  const [season, setSeason] = useState<number>(1);
  const [person, setPerson] = useState<Slot>(0);
  const [editing, setEditing] = useState<Editing>(null);
  const [naming, setNaming] = useState<Slot | null>(null);
  const [draft, setDraft] = useState({ course: '', lectures: '' });
  const [nameDraft, setNameDraft] = useState('');
  const [changed, setChanged] = useState('');
  const [entry, setEntry] = useState(0);
  const editor = useRef<HTMLDivElement>(null);
  const course = useRef<HTMLTextAreaElement>(null);

  const open = (subject: string, slot: Slot) => {
    if (!editable) return;
    const cell = data.cells[cellKey(season, subject, slot)];
    setNaming(null);
    setDraft({ course: cell?.course || '', lectures: cell?.lectures?.toString() || '' });
    setEditing({ subject, slot });
  };
  const save = () => {
    if (!editing) return;
    const lectures = readLectures(draft.lectures);
    const before = data.cells[cellKey(season, editing.subject, editing.slot)];
    if (lectures !== null && lectures !== (before?.lectures ?? null))
      setChanged(cellKey(season, editing.subject, editing.slot));
    void curriculum.saveCell(season, editing.subject, editing.slot, draft.course, lectures);
    setEditing(null);
  };
  const saveName = () => {
    if (naming === null) return;
    void curriculum.saveName(naming, nameDraft);
    setNaming(null);
  };

  useLayoutEffect(() => {
    if (!editing) return;
    grow(course.current);
    course.current?.focus();
    const end = course.current?.value.length || 0;
    course.current?.setSelectionRange(end, end);
  }, [editing]);
  // Pressing anywhere outside the open cell keeps what was typed.
  useEffect(() => {
    if (!editing) return;
    const outside = (event: PointerEvent) => {
      if (!editor.current?.contains(event.target as Node)) save();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  });

  const pickSeason = (next: number) => {
    if (next === season) return;
    save();
    setSeason(next);
    setEntry((n) => n + 1);
  };
  const pickPerson = (next: Slot) => {
    if (next === person) return;
    save();
    setPerson(next);
    setEntry((n) => n + 1);
  };
  const keys = (event: KeyboardEvent) => {
    if (composing(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(null);
    } else if (
      event.key === 'Enter' &&
      !(event.shiftKey && event.target instanceof HTMLTextAreaElement)
    ) {
      event.preventDefault();
      save();
    }
  };

  return (
    <div className="curriculum">
      <div className="curriculum-bar">
        <div
          className="curriculum-seg"
          role="group"
          aria-label="시즌"
          style={{ '--seg-index': season - 1, '--seg-count': SEASONS.length } as CSSProperties}
        >
          {SEASONS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === season}
              onClick={() => pickSeason(value)}
            >
              시즌{value}
            </button>
          ))}
        </div>
      </div>
      {curriculum.status === 'missing' && (
        <p className="curriculum-message" role="status">
          커리큘럼을 저장할 서버 준비가 아직이에요. 데이터베이스 설정이 끝나면 바로 쓸 수 있어요.
        </p>
      )}
      {curriculum.status === 'error' && (
        <p className="curriculum-message" role="status">
          커리큘럼을 불러오지 못했어요.{' '}
          <button type="button" onClick={() => void curriculum.reload()}>
            다시 불러오기
          </button>
        </p>
      )}
      {curriculum.error && (
        <p className="curriculum-message" role="alert">
          {curriculum.error}
        </p>
      )}
      <div className="curriculum-card" aria-busy={curriculum.status === 'loading'}>
        <div
          className="curriculum-seg curriculum-person"
          role="group"
          aria-label="사람"
          style={{ '--seg-index': person, '--seg-count': 2 } as CSSProperties}
        >
          {SLOTS.map((slot) => (
            <button
              key={slot}
              type="button"
              aria-pressed={slot === person}
              onClick={() => pickPerson(slot)}
            >
              {data.names[slot]}
            </button>
          ))}
        </div>
        <div
          key={entry}
          className={`curriculum-grid${entry ? ' entering' : ''}`}
          data-person={person}
          role="table"
          aria-label={`시즌${season} 커리큘럼`}
        >
          <div className="curriculum-head" role="row">
            <div role="columnheader" aria-label="과목" />
            {SLOTS.map((slot) => (
              <div key={slot} className={`slot-${slot}`} role="columnheader">
                {naming === slot ? (
                  <input
                    className="curriculum-name-input"
                    aria-label="이름"
                    value={nameDraft}
                    maxLength={MAX_NAME}
                    autoFocus
                    onChange={(event) => setNameDraft(event.target.value)}
                    onBlur={saveName}
                    onKeyDown={(event) => {
                      if (composing(event)) return;
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        saveName();
                      }
                      if (event.key === 'Escape') setNaming(null);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="curriculum-name"
                    disabled={!editable}
                    aria-label={`${data.names[slot]} 이름 바꾸기`}
                    onClick={() => {
                      save();
                      setNameDraft(data.names[slot]);
                      setNaming(slot);
                    }}
                  >
                    {data.names[slot]}
                    <Pencil aria-hidden="true" size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          {SUBJECTS.map(({ name, group }, row) => (
            <div
              key={name}
              className={`curriculum-row${group && row ? ' group-start' : ''}`}
              role="row"
              style={{ '--row': row } as CSSProperties}
            >
              <div className="curriculum-subject" role="rowheader">
                {name}
              </div>
              {SLOTS.map((slot) => {
                const key = cellKey(season, name, slot);
                const cell = data.cells[key];
                const open_ = editing?.subject === name && editing.slot === slot;
                const skipped = cell && cell.course.trim().toLowerCase() === 'x';
                return (
                  <div key={slot} className={`curriculum-slot slot-${slot}`} role="cell">
                    {open_ ? (
                      <div className="curriculum-cell editing" ref={editor} onKeyDown={keys}>
                        <textarea
                          ref={course}
                          rows={1}
                          value={draft.course}
                          maxLength={MAX_COURSE}
                          placeholder="누구의 어떤 강의"
                          aria-label={`${data.names[slot]} ${name} 강의`}
                          onChange={(event) => {
                            setDraft({ ...draft, course: event.target.value });
                            grow(event.target);
                          }}
                        />
                        <span className="curriculum-count-input">
                          <input
                            inputMode="numeric"
                            value={draft.lectures}
                            placeholder="0"
                            aria-label={`${data.names[slot]} ${name} 총 강 수`}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                lectures: event.target.value.replace(/\D/g, '').slice(0, 3),
                              })
                            }
                          />
                          강
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="curriculum-cell"
                        disabled={!editable}
                        aria-label={`${data.names[slot]} ${name}: ${
                          cell
                            ? `${cell.course}${cell.lectures !== null ? `, 총 ${cell.lectures}강` : ''}`
                            : '비어 있음'
                        }`}
                        onClick={() => open(name, slot)}
                      >
                        {!cell ? (
                          <span className="curriculum-add">추가</span>
                        ) : skipped ? (
                          <span className="curriculum-skip" />
                        ) : (
                          <span className="curriculum-course">{cell.course}</span>
                        )}
                        {cell && !skipped && cell.lectures !== null && (
                          <span
                            key={changed === key ? `${key}-changed` : key}
                            className={`curriculum-count${changed === key ? ' changed' : ''}`}
                          >
                            {cell.lectures}강
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
