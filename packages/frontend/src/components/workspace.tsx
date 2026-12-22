import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Bank } from '@/components/bank'
import { Documents } from '@/components/documents'
import { Plan } from '@/components/plan'
import { Study } from '@/components/progress'
import { inputClass } from '@/components/form'
import { Review } from '@/components/review'
import { Skills } from '@/components/skills'
import { Practice } from '@/features/practice/practice'
import { json, useApi, type Course, type Skill, type Starter } from '@/lib/api'

type View =
  | { name: 'study' }
  | { name: 'plan' }
  | { name: 'files' }
  | { name: 'bank' }
  | { name: 'skills' }
  | { name: 'review'; documentId: string }
  /** `from` is the tab to go back to. */
  | { name: 'practice'; attemptId: string; from: 'study' | 'bank' }

const COURSE_KEY = 'fortsite.courseId'

/** The signed-in app: pick a course, then work with its files, question bank and skills. */
export function Workspace({ onFocusChange }: { onFocusChange?: (focused: boolean) => void }) {
  const api = useApi()
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [starters, setStarters] = useState<Starter[]>([])
  const [courseId, setCourseId] = useState<string | null>(() => localStorage.getItem(COURSE_KEY))
  const [skills, setSkills] = useState<Skill[]>([])
  const [view, setView] = useState<View>({ name: 'study' })
  const [error, setError] = useState<string | null>(null)

  const loadCourses = useCallback(async () => {
    try {
      const res = await api<{ courses: Course[]; starters: Starter[] }>('/courses')
      setCourses(res.courses)
      setStarters(res.starters)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api])

  useEffect(() => {
    loadCourses()
  }, [loadCourses])

  // Keep the chosen course valid, defaulting to the first one.
  const course = courses?.find((c) => c.id === courseId) ?? courses?.[0] ?? null
  useEffect(() => {
    if (course) localStorage.setItem(COURSE_KEY, course.id)
  }, [course])

  const focused = view.name === 'practice'
  useEffect(() => {
    onFocusChange?.(focused)
  }, [focused, onFocusChange])

  const loadSkills = useCallback(async () => {
    if (!course) return setSkills([])
    try {
      const res = await api<{ skills: Skill[] }>(`/courses/${course.id}`)
      setSkills(res.skills)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, course])

  useEffect(() => {
    loadSkills()
  }, [loadSkills])

  if (courses === null) {
    return <p className="text-sm text-muted-foreground">{error ?? 'Loading…'}</p>
  }

  if (!course) {
    return (
      <main className="flex flex-col gap-8">
        <NewCourse starters={starters} onCreated={(c) => (setCourseId(c.id), loadCourses())} first />
      </main>
    )
  }

  const tabs: { name: View['name']; label: string }[] = [
    { name: 'study', label: 'Study' },
    { name: 'plan', label: 'Plan' },
    { name: 'files', label: 'Files' },
    { name: 'bank', label: 'Question bank' },
    { name: 'skills', label: `Skills (${skills.length})` },
  ]

  return (
    <main className="flex flex-col gap-6">
      <div className={`flex flex-wrap items-end gap-3 ${focused ? 'hidden' : ''}`}>
        <label className="flex flex-col gap-1 text-sm">
          Course
          <select
            className={inputClass}
            value={course.id}
            onChange={(e) => {
              setCourseId(e.target.value)
              setView({ name: 'study' })
            }}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <NewCourseToggle starters={starters} onCreated={(c) => (setCourseId(c.id), loadCourses())} />
      </div>

      <nav className={`flex gap-1 border-b ${focused ? 'hidden' : ''}`}>
        {tabs.map((t) => (
          <button
            key={t.name}
            onClick={() => setView({ name: t.name } as View)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              view.name === t.name ||
              (view.name === 'review' && t.name === 'files') ||
              (view.name === 'practice' && t.name === view.from)
                ? 'border-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {view.name === 'study' && (
        <Study
          course={course}
          skills={skills}
          onPractice={(attemptId) => setView({ name: 'practice', attemptId, from: 'study' })}
          onPlan={() => setView({ name: 'plan' })}
          onCourseChanged={loadCourses}
        />
      )}
      {view.name === 'plan' && <Plan course={course} skills={skills} onFiles={() => setView({ name: 'files' })} />}
      {view.name === 'files' && (
        <Documents
          course={course}
          courses={courses}
          onReview={(documentId) => setView({ name: 'review', documentId })}
          onPlan={() => setView({ name: 'plan' })}
          onSkillsChanged={loadSkills}
        />
      )}
      {view.name === 'review' && (
        <Review
          documentId={view.documentId}
          skills={skills}
          onBack={() => setView({ name: 'files' })}
          onSkillsChanged={loadSkills}
        />
      )}
      {view.name === 'bank' && (
        <Bank
          course={course}
          skills={skills}
          onPractice={(attemptId) => setView({ name: 'practice', attemptId, from: 'bank' })}
        />
      )}
      {view.name === 'practice' && (
        <Practice
          key={view.attemptId}
          attemptId={view.attemptId}
          backLabel={view.from === 'study' ? 'Back to Study' : 'Back to the bank'}
          onOpen={(attemptId) => setView({ name: 'practice', attemptId, from: view.from })}
          onExit={() => setView(view.from === 'study' ? { name: 'study' } : { name: 'bank' })}
        />
      )}
      {view.name === 'skills' && <Skills course={course} skills={skills} onChanged={loadSkills} />}
    </main>
  )
}

function NewCourseToggle(props: { starters: Starter[]; onCreated: (c: Course) => void }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <Button variant="outline" onClick={() => setOpen(true)}>
        New course
      </Button>
    )
  }
  return (
    <div className="w-full">
      <NewCourse {...props} onCreated={(c) => (setOpen(false), props.onCreated(c))} onCancel={() => setOpen(false)} />
    </div>
  )
}

function NewCourse({
  starters,
  onCreated,
  onCancel,
  first,
}: {
  starters: Starter[]
  onCreated: (c: Course) => void
  onCancel?: () => void
  first?: boolean
}) {
  const api = useApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError(null)
    try {
      const { course } = await api<{ course: Course }>(
        '/courses',
        json('POST', {
          name: String(data.get('name') ?? ''),
          starter: String(data.get('starter') ?? '') || null,
        }),
      )
      onCreated(course)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="font-heading text-lg font-semibold">{first ? 'Add your first course' : 'New course'}</h2>
      {first && (
        <p className="text-sm text-muted-foreground">
          Questions and skills are organized by course. Only you can see your courses.
        </p>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Name
        <input name="name" required maxLength={120} placeholder="Stanford CS103" className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Starting skills
        <select name="starter" defaultValue={starters[0]?.id ?? ''} className={inputClass}>
          <option value="">Start empty (the AI adds skills as it reads exams)</option>
          {starters.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} starter graph ({s.skillCount} skills)
            </option>
          ))}
        </select>
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create course'}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
