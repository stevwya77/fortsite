import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { STAGES } from '@/features/practice/stages'
import { useApi, type Course, type HomeView, type SessionFocus, type StudySession } from '@/lib/api'
import { useFirstName } from '@/lib/auth'
import { startPractice } from '@/lib/start-practice'
import { useAction } from '@/lib/use-action'
import { localToday, pct, plural, whenDue } from '@/lib/utils'

const MINUTES_KEY = 'fortsite.minutes'
const DEFAULT_MINUTES = 25
/** How often to look again while the AI is splitting an exam. */
const POLL_MS = 10_000

const bigButton = 'h-11 px-5 text-base'

/** "Good afternoon, Sam." The name comes from sign-in, in the browser only; it reads fine without one. */
export function Greeting({ children }: { children?: ReactNode }) {
  const name = useFirstName()
  const hour = new Date().getHours()
  const part = hour >= 4 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : 'evening'
  return (
    <div className="flex flex-col gap-1">
      <h1 className="font-heading text-3xl font-semibold tracking-tight">
        Good {part}
        {name && `, ${name}`}.
      </h1>
      {children && <p className="text-lg text-muted-foreground">{children}</p>}
    </div>
  )
}

/**
 * Home: one thing to do now, chosen for where the student is, then a few
 * numbers. Everything detailed (skill map, bank, files, plan) is on its own page.
 */
export function Home({
  course,
  onSession,
  onPractice,
  onFiles,
  onBank,
  onPlan,
  onReview,
  onSkillMap,
}: {
  course: Course
  /** A session started; its first question is open. */
  onSession: (session: StudySession, attemptId: string) => void
  onPractice: (attemptId: string) => void
  onFiles: () => void
  onBank: () => void
  onPlan: () => void
  /** Opens an exam's extracted questions. */
  onReview: (documentId: string) => void
  onSkillMap: () => void
}) {
  const api = useApi()
  const [home, setHome] = useState<HomeView | null>(null)
  /** The student asked for a session although something else was suggested. */
  const [wantsSession, setWantsSession] = useState(false)
  const { busy, error, setError, run } = useAction()

  const load = useCallback(async () => {
    try {
      const dayStart = new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
      setHome(await api<HomeView>(`/courses/${course.id}/home?today=${localToday()}&dayStart=${encodeURIComponent(dayStart)}`))
      setError(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, course.id, setError])

  useEffect(() => {
    load()
  }, [load])

  const splitting = home?.state === 'splitting'
  useEffect(() => {
    if (!splitting) return
    const timer = setInterval(load, POLL_MS)
    return () => clearInterval(timer)
  }, [splitting, load])

  if (!home) return <p className="text-sm text-muted-foreground">{error ?? 'Loading…'}</p>

  const { state, exam, resume, toCheck, progress } = home
  const settingUp = ['upload', 'split', 'splitting', 'check_questions'].includes(state)
  const showSession = state === 'session' || state === 'final_review' || (wantsSession && home.sessions.length > 0)

  const start = (session: StudySession) =>
    run(async () => onSession(session, await startPractice(api, session.items[0]!)))

  return (
    <div className="flex flex-col gap-8 py-4">
      <Greeting>
        {exam && `${exam.name} is ${exam.daysLeft === 0 ? 'today' : exam.daysLeft === 1 ? 'tomorrow' : `in ${exam.daysLeft} days`}.`}
      </Greeting>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {showSession ? (
        <SessionCard sessions={home.sessions} finalReview={state === 'final_review'} busy={busy} onStart={start} />
      ) : (
        <NowCard
          home={home}
          onContinue={() => onPractice(resume!.attemptId)}
          onFiles={onFiles}
          onBank={onBank}
          onPlan={onPlan}
          onReview={onReview}
          onOtherSession={() => setWantsSession(true)}
        />
      )}

      {!settingUp && (
        <section className="flex flex-col gap-5 rounded-xl border bg-card p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-semibold">Your progress</h2>
            <Button variant="link" className="px-0 text-base" onClick={onSkillMap}>
              View skill map <ArrowRight />
            </Button>
          </div>
          <dl className="grid grid-cols-3 gap-4">
            {progress.readiness !== null && (
              <Stat label={exam ? 'Exam readiness' : 'Course readiness'} value={pct(progress.readiness)} />
            )}
            <Stat label="Skills mastered" value={`${progress.mastered} / ${progress.skills}`} />
            <Stat label="Due for review" value={String(progress.due)} />
          </dl>
        </section>
      )}

      {resume && (state !== 'resume' || wantsSession) && (
        <LinkRow title="Pick up where you left off" action="Resume" onClick={() => onPractice(resume.attemptId)}>
          {resume.document} · Question {resume.label}
        </LinkRow>
      )}
      {toCheck && state !== 'check_questions' && (
        <LinkRow title="New questions to check" action="Review" onClick={() => onReview(toCheck.documentId)}>
          {toCheck.title} · {plural(toCheck.questions, 'question')}
        </LinkRow>
      )}
    </div>
  )
}

/** The main card: a small label, a title, a sentence and the page's one filled button. */
function MainCard({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-xl border bg-card p-6 sm:p-8">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-primary">{label}</p>
        <h2 className="font-heading text-2xl font-semibold tracking-tight">{title}</h2>
      </div>
      {children}
    </section>
  )
}

/** What the session drills, from the student's own first tries. */
function focusText({ evidence, correct }: SessionFocus) {
  if (!evidence) return "You haven't practiced this skill yet, and others you're learning build on it."
  if (correct * 2 >= evidence) return `You got ${correct} of ${plural(evidence, 'step')} right on the first try so far. This session drills it.`
  return "You've started learning this skill. This session drills it."
}

function SessionCard({
  sessions,
  finalReview,
  busy,
  onStart,
}: {
  sessions: StudySession[]
  finalReview: boolean
  busy: boolean
  onStart: (session: StudySession) => void
}) {
  const [minutes, setMinutes] = useState(() => Number(localStorage.getItem(MINUTES_KEY)) || DEFAULT_MINUTES)
  const session = sessions.find((s) => s.minutes === minutes) ?? sessions[0]!
  const { focus, reviews, items } = session
  const count = items.length

  function choose(m: number) {
    localStorage.setItem(MINUTES_KEY, String(m))
    setMinutes(m)
  }

  const title = finalReview
    ? 'Final review'
    : (focus?.name ?? (reviews ? "Review what you've mastered" : "Try a question you haven't seen"))
  const text = finalReview
    ? items.some((i) => i.kind !== 'new')
      ? 'Reviews that are due and skills still being learned, most exam points first.'
      : 'Questions on what the exam covers, most exam points first.'
    : focus
      ? focusText(focus)
      : reviews
        ? 'Mastered skills come back inside full questions, so they last.'
        : 'It comes from your own exams, and it shows which skills to work on next.'

  return (
    <MainCard label="Recommended for today" title={title}>
      <p className="text-base text-muted-foreground">{text}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-base">How long would you like to study?</legend>
        <div className="flex flex-wrap gap-2">
          {sessions.map((s) => (
            <label
              key={s.minutes}
              className="cursor-pointer rounded-lg border px-4 py-2 text-base has-checked:border-primary has-checked:bg-primary/10 has-checked:font-medium has-checked:text-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="minutes"
                className="sr-only"
                checked={s.minutes === session.minutes}
                onChange={() => choose(s.minutes)}
              />
              {s.minutes} min
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button className={bigButton} disabled={busy} onClick={() => onStart(session)}>
          {busy ? (items[0]!.questionId ? 'Opening…' : 'Writing a problem…') : finalReview ? 'Start final review' : 'Start studying'}
          {!busy && <ArrowRight />}
        </Button>
        <p className="text-sm text-muted-foreground">
          {reviews === count ? plural(count, 'scheduled review') : plural(count, 'question')}, about {session.estimate} min
          {reviews > 0 && reviews < count && ` · Includes ${plural(reviews, 'scheduled review')}`}
          {/* Even the shortest question can be longer than the time chosen. */}
          {session.estimate > session.minutes * 1.2 && '. You can stop partway and pick it up later.'}
        </p>
      </div>
    </MainCard>
  )
}

/** Every situation that isn't a study session. */
function NowCard({
  home,
  onContinue,
  onFiles,
  onBank,
  onPlan,
  onReview,
  onOtherSession,
}: {
  home: HomeView
  onContinue: () => void
  onFiles: () => void
  onBank: () => void
  onPlan: () => void
  onReview: (documentId: string) => void
  onOtherSession: () => void
}) {
  const { state, resume, toCheck, nextReviewAt } = home
  const text = 'text-base text-muted-foreground'

  if (state === 'resume' && resume) {
    const stage = STAGES.find((s) => s.id === resume.stage)
    return (
      <MainCard label="Continue your last question" title={`Question ${resume.label}`}>
        <p className={text}>
          From {resume.document}.{stage && stage.id !== 'unit' && ` You're at the ${stage.label.toLowerCase()} stage.`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button className={bigButton} onClick={onContinue}>
            Continue <ArrowRight />
          </Button>
          {home.sessions.length > 0 && (
            <Button variant="ghost" className={bigButton} onClick={onOtherSession}>
              Start a new session instead
            </Button>
          )}
        </div>
      </MainCard>
    )
  }
  if (state === 'caught_up') {
    const next = whenDue(nextReviewAt)
    return (
      <MainCard label="Today" title="You're caught up for today">
        <p className={text}>
          {home.progress.due > 0
            ? "The reviews that are left use questions you've just practiced, so they can wait until tomorrow."
            : `No reviews are waiting.${nextReviewAt ? ` Next reviews: ${next === 'due now' ? 'later today' : next}.` : ''}`}
        </p>
        <div>
          {home.sessions.length > 0 ? (
            <Button variant="outline" className={bigButton} onClick={onOtherSession}>
              Keep studying anyway
            </Button>
          ) : (
            <Button variant="outline" className={bigButton} onClick={onBank}>
              Browse the question bank
            </Button>
          )}
        </div>
      </MainCard>
    )
  }

  const card = {
    upload: {
      title: 'Upload your first practice exam',
      text: 'Fortsite splits it into questions and the skills behind them, then builds your study sessions from those.',
      button: 'Upload an exam',
      go: onFiles,
    },
    split: {
      title: 'Split your exam into questions',
      text: 'Your exam is uploaded. The AI pulls out each question, its steps and the skills it uses, which takes a minute or two.',
      button: 'Go to your files',
      go: onFiles,
    },
    splitting: {
      title: 'Your exam is being split into questions',
      text: 'This takes a minute or two. The questions show up here when they are ready to check.',
      button: null,
      go: onFiles,
    },
    check_questions: {
      title: 'Review your extracted questions',
      text: `${toCheck ? `${plural(toCheck.questions, 'question')} from ${toCheck.title}. ` : ''}Check that each one was read correctly, and it's ready to practice.`,
      button: 'Review questions',
      go: () => (toCheck ? onReview(toCheck.documentId) : onFiles()),
    },
    held_back: {
      title: 'Nothing to practice in this mode yet',
      text: "The questions in your bank use skills the class hasn't reached, or that the next exam doesn't cover.",
      button: 'Open your plan',
      go: onPlan,
    },
  }[state as 'upload' | 'split' | 'splitting' | 'check_questions' | 'held_back']

  return (
    <MainCard label="Next step" title={card.title}>
      <p className={text}>{card.text}</p>
      {card.button && (
        <div>
          <Button className={bigButton} onClick={card.go}>
            {card.button} <ArrowRight />
          </Button>
        </div>
      )}
    </MainCard>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse justify-end gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-heading text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

/** A quieter next step below the main card: the whole row is one button. */
function LinkRow({ title, action, onClick, children }: { title: string; action: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center justify-between gap-4 rounded-xl border bg-card px-6 py-4 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-8"
    >
      <span className="min-w-0">
        <span className="block text-base font-medium">{title}</span>
        <span className="block text-sm text-muted-foreground">{children}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-base font-medium text-primary">
        {action} <ArrowRight className="size-4" />
      </span>
    </button>
  )
}
