import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Settings as SettingsIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Bank } from '@/components/bank'
import { Documents } from '@/components/documents'
import { Plan } from '@/components/plan'
import { Greeting, Home } from '@/components/home'
import { Progress } from '@/components/progress'
import { inputClass } from '@/components/form'
import { Review } from '@/components/review'
import { Settings } from '@/components/settings'
import { Skills } from '@/components/skills'
import { Practice } from '@/features/practice/practice'
import { json, useApi, type Course, type Skill, type Starter, type StudySession } from '@/lib/api'
import { UserButton } from '@/lib/auth'
import { startPractice } from '@/lib/start-practice'

type View =
  | { name: 'home' }
  | { name: 'progress'; showMap?: boolean }
  | { name: 'plan' }
  | { name: 'files' }
  | { name: 'bank' }
  | { name: 'skills' }
  | { name: 'review'; documentId: string }
  /** `from` is the page to go back to. */
  | { name: 'practice'; attemptId: string; from: From; session?: { items: StudySession['items']; index: number } }

type From = 'home' | 'progress' | 'bank'

const BACK_LABEL: Record<From, string> = {
  home: 'Back to Home',
  progress: 'Back to Progress',
  bank: 'Back to the bank',
}

/** The tabs of the Courses page. */
const COURSE_TABS = [
  { name: 'files', label: 'Files' },
  { name: 'bank', label: 'Question bank' },
  { name: 'plan', label: 'Plan' },
  { name: 'skills', label: 'Skills' },
] as const

const COURSE_KEY = 'fortsite.courseId'

/**
 * The signed-in app: Home, the course's own material, and progress, for one
 * course at a time. While working a question, only that question shows.
 */
export function Workspace() {
  const api = useApi()
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [starters, setStarters] = useState<Starter[]>([])
  const [courseId, setCourseId] = useState<string | null>(() => localStorage.getItem(COURSE_KEY))
  const [skills, setSkills] = useState<Skill[]>([])
  const [view, setView] = useState<View>({ name: 'home' })
  const [settings, setSettings] = useState(false)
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

  const go = (next: View) => {
    setSettings(false)
    setView(next)
    window.scrollTo({ top: 0 })
  }

  if (view.name === 'practice' && course) {
    const { from, session } = view
    const nextItem = session?.items[session.index + 1]
    return (
      <main className="mx-auto flex min-h-svh max-w-5xl flex-col gap-6 p-6">
        <Practice
          key={view.attemptId}
          attemptId={view.attemptId}
          backLabel={BACK_LABEL[from]}
          onOpen={(attemptId) => go({ ...view, attemptId })}
          onExit={() => go({ name: from })}
          session={
            session && {
              number: session.index + 1,
              total: session.items.length,
              onNext: nextItem
                ? async () => {
                    const attemptId = await startPractice(api, nextItem)
                    go({ name: 'practice', attemptId, from, session: { items: session.items, index: session.index + 1 } })
                  }
                : null,
            }
          }
        />
      </main>
    )
  }

  const inCourse = view.name === 'review' || COURSE_TABS.some((t) => t.name === view.name)
  const pages: { label: string; view: View; current: boolean }[] = [
    { label: 'Home', view: { name: 'home' }, current: view.name === 'home' },
    { label: 'Courses', view: { name: 'files' }, current: inCourse },
    { label: 'Progress', view: { name: 'progress' }, current: view.name === 'progress' },
  ]
  const practiceFrom = (from: From) => (attemptId: string) => go({ name: 'practice', attemptId, from })
  const created = (c: Course) => {
    setCourseId(c.id)
    loadCourses()
    go({ name: 'home' })
  }

  return (
    <div className="mx-auto flex min-h-svh max-w-4xl flex-col gap-6 p-6">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p className="font-heading text-xl font-semibold">Fortsite</p>
        {course && (
          <nav aria-label="Main" className="order-last flex w-full gap-1 sm:order-none sm:w-auto">
            {pages.map((p) => (
              <Button
                key={p.label}
                variant={p.current && !settings ? 'secondary' : 'ghost'}
                aria-current={p.current && !settings ? 'page' : undefined}
                onClick={() => go(p.view)}
              >
                {p.label}
              </Button>
            ))}
          </nav>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {course && (
            <select
              aria-label="Course"
              className={`${inputClass} max-w-32 truncate sm:max-w-44`}
              value={course.id}
              onChange={(e) => {
                setCourseId(e.target.value)
                go({ name: 'home' })
              }}
            >
              {courses?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <Button
            size="icon"
            variant={settings ? 'secondary' : 'ghost'}
            onClick={() => setSettings(!settings)}
            aria-pressed={settings}
            aria-label="Settings"
            title="Settings"
          >
            <SettingsIcon />
          </Button>
          <UserButton />
        </div>
      </header>

      {settings && <Settings onBack={() => setSettings(false)} />}

      {/* Kept mounted while on Settings so the open page and unsaved edits survive the trip. */}
      <main className={settings ? 'hidden' : 'flex flex-col gap-6'}>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {courses === null ? (
          !error && <p className="text-sm text-muted-foreground">Loading…</p>
        ) : !course ? (
          <>
            <Greeting />
            <NewCourse starters={starters} onCreated={created} first />
          </>
        ) : (
          <>
            {inCourse && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h1 className="font-heading text-2xl font-semibold">{course.name}</h1>
                  <NewCourseToggle starters={starters} onCreated={created} />
                </div>
                <nav aria-label="Course" className="flex gap-1 overflow-x-auto border-b">
                  {COURSE_TABS.map((t) => {
                    const current = view.name === t.name || (view.name === 'review' && t.name === 'files')
                    return (
                      <button
                        key={t.name}
                        onClick={() => go({ name: t.name })}
                        aria-current={current ? 'page' : undefined}
                        className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${
                          current ? 'border-primary' : 'border-transparent text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {t.label}
                      </button>
                    )
                  })}
                </nav>
              </>
            )}

            {view.name === 'home' && (
              <Home
                key={course.id}
                course={course}
                onSession={(session, attemptId) =>
                  go({ name: 'practice', attemptId, from: 'home', session: { items: session.items, index: 0 } })
                }
                onPractice={practiceFrom('home')}
                onFiles={() => go({ name: 'files' })}
                onBank={() => go({ name: 'bank' })}
                onPlan={() => go({ name: 'plan' })}
                onReview={(documentId) => go({ name: 'review', documentId })}
                onSkillMap={() => go({ name: 'progress', showMap: true })}
              />
            )}
            {view.name === 'progress' && (
              <Progress
                course={course}
                skills={skills}
                onPractice={practiceFrom('progress')}
                onPlan={() => go({ name: 'plan' })}
                onCourseChanged={loadCourses}
                showMap={view.showMap}
              />
            )}
            {view.name === 'plan' && <Plan course={course} skills={skills} onFiles={() => go({ name: 'files' })} />}
            {view.name === 'files' && (
              <Documents
                course={course}
                courses={courses}
                onReview={(documentId) => go({ name: 'review', documentId })}
                onPlan={() => go({ name: 'plan' })}
                onSkillsChanged={loadSkills}
              />
            )}
            {view.name === 'review' && (
              <Review
                documentId={view.documentId}
                skills={skills}
                onBack={() => go({ name: 'files' })}
                onSkillsChanged={loadSkills}
              />
            )}
            {view.name === 'bank' && <Bank course={course} skills={skills} onPractice={practiceFrom('bank')} />}
            {view.name === 'skills' && <Skills course={course} skills={skills} onChanged={loadSkills} />}
          </>
        )}
      </main>
    </div>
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
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border bg-card p-4">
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
