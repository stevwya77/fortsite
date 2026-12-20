import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inputClass } from '@/components/form'
import { json, useApi, type Course, type CourseExam, type CoursePlan, type Skill, type SyllabusWeek } from '@/lib/api'
import { localToday, weightSourceText } from '@/lib/utils'

/**
 * The course plan behind the study modes: upcoming exams, the syllabus's
 * weeks and the skills each one teaches, and the exam weights cram mode uses.
 * The AI fills these in from a syllabus or rubric under Files; the student
 * corrects them here.
 */
export function Plan({ course, skills, onFiles }: { course: Course; skills: Skill[]; onFiles: () => void }) {
  const api = useApi()
  const [plan, setPlan] = useState<CoursePlan | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setPlan(await api<CoursePlan>(`/courses/${course.id}/plan`))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, course.id])

  useEffect(() => {
    load()
  }, [load])

  if (!plan) return <p className="text-sm text-muted-foreground">{error ?? 'Loading…'}</p>

  return (
    <section className="flex flex-col gap-10">
      <p className="text-sm text-muted-foreground">
        Your plan shapes what the Study tab offers. In <strong>study along</strong> mode, it only practices skills from
        weeks the class has reached. In <strong>cram</strong> mode, it ranks everything the next exam covers by how much
        it's worth. In both, reviews are pulled forward to land before the next exam. The AI fills this in from a
        syllabus or rubric you upload under{' '}
        <button className="underline underline-offset-2 hover:text-foreground" onClick={onFiles}>
          Files
        </button>
        ; correct anything here.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Exams course={course} exams={plan.exams} weeks={plan.weeks} onChanged={load} />
      <Weeks key={JSON.stringify(plan.weeks)} course={course} weeks={plan.weeks} skills={skills} onSaved={load} />
      <Weights plan={plan} skills={skills} onSaved={load} />
    </section>
  )
}

function Exams({
  course,
  exams,
  weeks,
  onChanged,
}: {
  course: Course
  exams: CourseExam[]
  weeks: SyllabusWeek[]
  onChanged: () => void
}) {
  const api = useApi()
  const [error, setError] = useState<string | null>(null)
  const today = localToday()

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setError(null)
    try {
      await api(
        `/courses/${course.id}/exams`,
        json('POST', {
          name: String(data.get('name') ?? ''),
          date: String(data.get('date') ?? ''),
          throughWeek: Number(data.get('throughWeek')) || null,
        }),
      )
      form.reset()
      onChanged()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold">Exams</h2>
        <p className="text-sm text-muted-foreground">
          The next exam sets cram mode's deadline. "Covers" limits cram mode to the weeks the exam is on.
        </p>
      </div>
      {exams.length > 0 && (
        <ul className="flex flex-col gap-2">
          {exams.map((e) => (
            <ExamRow key={`${e.id}-${e.date}-${e.name}-${e.throughWeek}`} exam={e} weeks={weeks} past={e.date < today} onChanged={onChanged} />
          ))}
        </ul>
      )}
      <form onSubmit={add} className="grid gap-2 rounded-lg border border-dashed p-3 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-sm">
          Exam
          <input name="name" required maxLength={120} placeholder="Midterm 1" className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Date
          <input name="date" type="date" required className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Covers
          <WeekSelect name="throughWeek" weeks={weeks} defaultValue={null} />
        </label>
        <Button type="submit" size="sm">
          Add exam
        </Button>
      </form>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

function WeekSelect({
  weeks,
  defaultValue,
  name,
  onChange,
}: {
  weeks: SyllabusWeek[]
  defaultValue: number | null
  name?: string
  onChange?: (week: number | null) => void
}) {
  return (
    <select
      name={name}
      defaultValue={defaultValue ?? ''}
      onChange={(e) => onChange?.(Number(e.target.value) || null)}
      className={inputClass}
      disabled={!weeks.length}
      title={weeks.length ? undefined : 'Add syllabus weeks to limit an exam to some of them'}
    >
      <option value="">Everything so far</option>
      {weeks.map((w) => (
        <option key={w.week} value={w.week}>
          Through week {w.week}
        </option>
      ))}
    </select>
  )
}

function ExamRow({ exam, weeks, past, onChanged }: { exam: CourseExam; weeks: SyllabusWeek[]; past: boolean; onChanged: () => void }) {
  const api = useApi()
  const [draft, setDraft] = useState(exam)
  const [error, setError] = useState<string | null>(null)
  const changed = draft.name !== exam.name || draft.date !== exam.date || draft.throughWeek !== exam.throughWeek

  async function run(request: () => Promise<unknown>) {
    setError(null)
    try {
      await request()
      onChanged()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <li className={`flex flex-col gap-1 rounded-lg border p-3 ${past ? 'opacity-60' : ''}`}>
      <div className="grid gap-2 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-center">
        <input
          aria-label="Exam name"
          value={draft.name}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={inputClass}
        />
        <input
          aria-label="Exam date"
          type="date"
          value={draft.date}
          onChange={(e) => setDraft({ ...draft, date: e.target.value })}
          className={inputClass}
        />
        <WeekSelect weeks={weeks} defaultValue={draft.throughWeek} onChange={(throughWeek) => setDraft({ ...draft, throughWeek })} />
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={!changed || !draft.name.trim() || !draft.date}
            onClick={() => run(() => api(`/exams/${exam.id}`, json('PATCH', draft)))}
          >
            Save
          </Button>
          <Button size="sm" variant="outline" onClick={() => run(() => api(`/exams/${exam.id}`, { method: 'DELETE' }))}>
            Remove
          </Button>
        </div>
      </div>
      {past && <p className="text-xs text-muted-foreground">This exam has passed.</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </li>
  )
}

/** A skill picker that adds one skill to a list. */
function AddSkill({ skills, taken, onAdd, label }: { skills: Skill[]; taken: string[]; onAdd: (id: string) => void; label: string }) {
  const left = skills.filter((s) => !taken.includes(s.id))
  if (!left.length) return null
  return (
    <select
      aria-label={label}
      value=""
      onChange={(e) => e.target.value && onAdd(e.target.value)}
      className={`${inputClass} w-auto max-w-56`}
    >
      <option value="">{label}…</option>
      {left.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  )
}

function Weeks({ course, weeks, skills, onSaved }: { course: Course; weeks: SyllabusWeek[]; skills: Skill[]; onSaved: () => void }) {
  const api = useApi()
  const [draft, setDraft] = useState<SyllabusWeek[]>(weeks)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const name = (id: string) => skills.find((s) => s.id === id)?.name ?? 'Deleted skill'
  const today = localToday()
  const current = draft.filter((w) => w.startsOn && w.startsOn <= today).at(-1)?.week

  const update = (i: number, change: Partial<SyllabusWeek>) => {
    setSaved(false)
    setDraft(draft.map((w, j) => (j === i ? { ...w, ...change } : w)))
  }

  function addWeek() {
    const last = draft.at(-1)
    const startsOn = last?.startsOn ? addDays(last.startsOn, 7) : null
    setSaved(false)
    setDraft([...draft, { week: (last?.week ?? 0) + 1, startsOn, title: '', topics: '', skillIds: [] }])
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await api(
        `/courses/${course.id}/weeks`,
        json('PUT', { weeks: draft.map(({ week, startsOn, title, topics, skillIds }) => ({ week, startsOn: startsOn || null, title, topics, skillIds })) }),
      )
      setSaved(true)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const unplaced = skills.filter((s) => !draft.some((w) => w.skillIds.includes(s.id)))

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold">Syllabus weeks</h2>
        <p className="text-sm text-muted-foreground">
          {draft.length
            ? 'Each week counts as taught from its start date. List a skill in the first week that teaches it. A skill in no week follows the other skills in its unit, or is always open.'
            : 'Optional. Upload your syllabus under Files and the AI fills these in, or add weeks by hand. Without weeks, study along mode opens every skill.'}
        </p>
      </div>
      {draft.length > 0 && (
        <ol className="flex flex-col gap-2">
          {draft.map((w, i) => (
            <li key={i} className={`flex flex-col gap-2 rounded-lg border p-3 ${w.week === current ? 'border-foreground' : ''}`}>
              <div className="grid gap-2 sm:grid-cols-[7rem_10rem_1fr_auto] sm:items-center">
                <label className="flex items-center gap-1 text-sm">
                  Week
                  <input
                    aria-label="Week number"
                    type="number"
                    min={1}
                    max={60}
                    value={w.week}
                    onChange={(e) => update(i, { week: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
                <input
                  aria-label="First class day"
                  type="date"
                  value={w.startsOn ?? ''}
                  onChange={(e) => update(i, { startsOn: e.target.value || null })}
                  className={inputClass}
                />
                <input
                  aria-label="Week title"
                  placeholder="Title"
                  maxLength={120}
                  value={w.title}
                  onChange={(e) => update(i, { title: e.target.value })}
                  className={inputClass}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove week ${w.week}`}
                  onClick={() => (setSaved(false), setDraft(draft.filter((_, j) => j !== i)))}
                >
                  <X />
                </Button>
              </div>
              <input
                aria-label="Topics"
                placeholder="Lecture topics"
                maxLength={1000}
                value={w.topics}
                onChange={(e) => update(i, { topics: e.target.value })}
                className={inputClass}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {w.week === current && <span className="rounded-full bg-foreground px-2 text-xs text-background">This week</span>}
                {w.skillIds.map((id) => (
                  <span key={id} className="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs">
                    {name(id)}
                    <button aria-label={`Remove ${name(id)}`} onClick={() => update(i, { skillIds: w.skillIds.filter((s) => s !== id) })}>
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                <AddSkill skills={skills} taken={w.skillIds} label="Add a skill" onAdd={(id) => update(i, { skillIds: [...w.skillIds, id] })} />
              </div>
            </li>
          ))}
        </ol>
      )}
      {draft.length > 0 && unplaced.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not in any week: {unplaced.map((s) => s.name).join(', ')}.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={addWeek}>
          Add a week
        </Button>
        {(draft.length > 0 || weeks.length > 0) && (
          <Button size="sm" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : 'Save weeks'}
          </Button>
        )}
        {saved && <span className="text-xs text-muted-foreground">Saved.</span>}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function Weights({ plan, skills, onSaved }: { plan: CoursePlan; skills: Skill[]; onSaved: () => void }) {
  const name = (id: string) => skills.find((s) => s.id === id)?.name ?? 'Deleted skill'
  const top = [...(plan.weights?.shares ?? [])].sort((a, b) => b.share - a.share)
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="font-heading text-lg font-semibold">What the exam is worth</h2>
        <p className="text-sm text-muted-foreground">
          {weightSourceText(plan.weights?.source ?? null)} Cram mode narrows these to the weeks the next exam covers.
        </p>
      </div>
      {top.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {top.map((w) => (
            <li key={w.skillId} className="grid grid-cols-[minmax(0,12rem)_1fr_3rem] items-center gap-2">
              <span className="truncate">{name(w.skillId)}</span>
              <span className="h-2 rounded-full bg-muted">
                <span className="block h-2 rounded-full bg-foreground/70" style={{ width: `${Math.max(2, w.share * 100 / top[0]!.share)}%` }} />
              </span>
              <span className="text-right text-xs text-muted-foreground">{Math.round(w.share * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
      {plan.rubrics.map((r) => (
        <Rubric key={`${r.documentId}-${JSON.stringify(r.weights)}`} rubric={r} skills={skills} onSaved={onSaved} />
      ))}
    </div>
  )
}

function Rubric({ rubric, skills, onSaved }: { rubric: CoursePlan['rubrics'][number]; skills: Skill[]; onSaved: () => void }) {
  const api = useApi()
  const [rows, setRows] = useState(rubric.weights)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = (id: string) => skills.find((s) => s.id === id)?.name ?? 'Deleted skill'
  const total = rows.reduce((n, r) => n + (r.points || 0), 0)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await api(`/documents/${rubric.documentId}/weights`, json('PUT', { weights: rows }))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">Rubric: {rubric.title}</h3>
      {!rubric.read && !rows.length ? (
        <p className="text-xs text-muted-foreground">Not read yet. Use Read rubric under Files, or add points by hand.</p>
      ) : (
        <p className="text-xs text-muted-foreground">Points per skill ({total} in all). A part worth points for several skills is split between them.</p>
      )}
      <ul className="flex flex-col gap-1">
        {rows.map((r, i) => (
          <li key={r.skillId} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{name(r.skillId)}</span>
            <input
              aria-label={`Points for ${name(r.skillId)}`}
              type="number"
              min={0}
              step="any"
              value={r.points}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, points: Number(e.target.value) } : x)))}
              className={`${inputClass} w-20`}
            />
            <Button size="sm" variant="ghost" aria-label={`Remove ${name(r.skillId)}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <AddSkill skills={skills} taken={rows.map((r) => r.skillId)} label="Add a skill" onAdd={(skillId) => setRows([...rows, { skillId, points: 1 }])} />
        <Button size="sm" disabled={busy} onClick={save}>
          {busy ? 'Saving…' : 'Save points'}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
