import { useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { AlertTriangle, ArrowLeft, Clock, Sparkles } from 'lucide-react'
import { ReadinessCard, ReviewReminder } from '@/components/engagement'
import { Button } from '@/components/ui/button'
import { UnitTags } from '@/components/unit-tags'
import { bySkillOrder, localToday, shortDate, weightSourceText, whenDue } from '@/lib/utils'
import {
  json,
  useApi,
  type AttemptView,
  type Course,
  type NextItem,
  type NextUp,
  type Phase,
  type PlanSummary,
  type Readiness,
  type Reminder,
  type Skill,
  type SkillProgress,
  type StudyMode,
} from '@/lib/api'

const KIND_LABEL: Record<NextItem['kind'], string> = {
  continue: 'Pick up',
  review: 'Review',
  learn: 'Drill',
  new: 'Try',
}

const PHASE_LABEL: Record<Phase, string> = {
  new: 'Not practiced yet',
  learn: 'Learning',
  secure: 'Mastered, securing',
  maintain: 'Mastered, maintaining',
}

const PHASE_HELP: Record<Phase, string> = {
  new: "You haven't worked a step that uses this skill yet.",
  learn: 'Still building it. The app drills it in small problems until it holds.',
  secure: 'Mastered. It comes back inside full questions at growing gaps so it sticks.',
  maintain: 'Mastered and lasting. Reviews are weeks apart now.',
}

/** Block colors on the skill map, by phase. */
const PHASE_STYLE: Record<Phase, string> = {
  new: 'border-dashed bg-background text-muted-foreground',
  learn: 'border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100',
  secure: 'border-emerald-400 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100',
  maintain: 'border-emerald-600 bg-emerald-600 text-white',
}

const pct = (n: number) => `${Math.round(n * 100)}%`

/**
 * The study screen: what to practice next, chosen from the student's
 * mastery, and the skill map with its cracks.
 */
export function Study({
  course,
  skills,
  onPractice,
  onPlan,
  onCourseChanged,
}: {
  course: Course
  skills: Skill[]
  onPractice: (attemptId: string) => void
  /** Opens the Plan tab (syllabus weeks, exams, exam weights). */
  onPlan: () => void
  onCourseChanged: () => void
}) {
  const api = useApi()
  const [next, setNext] = useState<NextUp | null>(null)
  const [plan, setPlan] = useState<PlanSummary | null>(null)
  const [progress, setProgress] = useState<SkillProgress[] | null>(null)
  const [readiness, setReadiness] = useState<Readiness | null>(null)
  const [reminder, setReminder] = useState<Reminder | null>(null)
  const [mastered, setMastered] = useState(0.95)
  const [selected, setSelected] = useState<string | null>(null)
  const [openUnit, setOpenUnit] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const p = await api<{
        skills: SkillProgress[]
        mastered: number
        next: NextUp
        plan: PlanSummary
        readiness: Readiness | null
        reminder: Reminder
      }>(`/courses/${course.id}/progress?today=${localToday()}`)
      setNext(p.next)
      setReadiness(p.readiness)
      setReminder(p.reminder)
      setPlan(p.plan)
      setProgress(p.skills)
      setMastered(p.mastered)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, course.id])

  useEffect(() => {
    load()
  }, [load])

  async function start(key: string, run: () => Promise<AttemptView>) {
    setBusy(key)
    setError(null)
    try {
      onPractice((await run()).attempt.id)
    } catch (err) {
      setError((err as Error).message)
      setBusy(null)
    }
  }

  async function setMode(mode: StudyMode) {
    setBusy('mode')
    setError(null)
    try {
      await api(`/courses/${course.id}`, json('PATCH', { mode }))
      onCourseChanged()
      await load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const startItem = (item: NextItem, i: number) =>
    start(`item-${i}`, () =>
      item.kind === 'learn'
        ? api<AttemptView>(`/skills/${item.skillId}/practice`, json('POST', {}))
        : api<AttemptView>(`/questions/${item.questionId}/attempts`, json('POST', {})),
    )

  const name = (id: string) => skills.find((s) => s.id === id)?.name ?? 'a skill'
  const byId = new Map(progress?.map((p) => [p.skillId, p]))
  const units = groupUnits(skills)
  /** Opens a skill from anywhere, zooming into its unit. */
  const jumpTo = (id: string) => {
    const unit = unitOf(skills.find((s) => s.id === id))
    zoom(() => (setOpenUnit(unit), setSelected(id)))
  }
  /** Opens a skill and scrolls the map into view. */
  const showSkill = (id: string) => {
    jumpTo(id)
    document.getElementById('skill-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const repaired = skills.filter((s) => byId.get(s.id)?.repairedThisWeek)
  const chosen = selected ? skills.find((s) => s.id === selected) : null
  const chosenProgress = selected ? byId.get(selected) : undefined

  return (
    <section className="flex flex-col gap-8">
      <ModeCard mode={plan?.mode ?? course.mode} plan={plan} busy={busy !== null} onMode={setMode} onPlan={onPlan} />

      {readiness && <ReadinessCard readiness={readiness} plan={plan} onSkill={showSkill} />}

      <div className="flex flex-col gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Next up</h2>
          {next && (
            <p className="text-sm text-muted-foreground">
              {next.counts.due} {next.counts.due === 1 ? 'skill' : 'skills'} due for review · {next.counts.weak} still
              being learned · {next.counts.untried} {next.counts.untried === 1 ? 'question' : 'questions'} not tried yet
            </p>
          )}
        </div>
        {reminder && <ReviewReminder reminder={reminder} courseName={course.name} courseId={course.id} />}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!next ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : next.items.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            {next.counts.practicable === 0
              ? plan?.heldBack
                ? 'Nothing to practice in this mode yet: the questions in your bank use skills the class hasn\'t reached, or that the next exam doesn\'t cover.'
                : 'Nothing to practice yet. Upload an exam under Files, split it, and review its questions.'
              : "You're all caught up: nothing is due and every question has been tried. Come back when a review is due, or practice anything from the bank."}
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {next.items.map((item, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="mr-2 rounded-full border px-1.5 text-xs font-medium">{KIND_LABEL[item.kind]}</span>
                    {/* Units only as tags below, once the unit step is answered: they're its answer. */}
                    {item.label ? (
                      <>Question {item.label}</>
                    ) : (
                      <>A short problem the AI writes for {name(item.skillId!)}</>
                    )}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.reason}</p>
                  <UnitTags units={item.units} />
                </div>
                <Button size="sm" disabled={busy !== null} onClick={() => startItem(item, i)}>
                  {busy === `item-${i}`
                    ? item.label
                      ? 'Opening…'
                      : 'Writing a problem…'
                    : item.kind === 'continue'
                      ? 'Continue'
                      : 'Start'}
                </Button>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div id="skill-map" className="flex scroll-mt-4 flex-col gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Your skill map</h2>
          <p className="text-sm text-muted-foreground">
            Each block is a unit of the course, filled with the skills it's made of. Cracked skills are ones you're
            still learning; a clock means a review is due. Tap a unit to zoom in, and a skill for details.
          </p>
          {repaired.length > 0 && (
            <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-emerald-700 dark:text-emerald-300">
              <Sparkles className="size-3.5" aria-hidden /> Cracks repaired this week:{' '}
              {repaired.map((s, i) => (
                <span key={s.id}>
                  {i > 0 && ', '}
                  <button className="underline underline-offset-2" onClick={() => jumpTo(s.id)}>
                    {s.name}
                  </button>
                </span>
              ))}
            </p>
          )}
        </div>
        <Legend />
        {progress && (
          <SkillMap
            units={units}
            byId={byId}
            open={openUnit}
            onOpen={(unit) => zoom(() => (setOpenUnit(unit), setSelected(null)))}
            selected={selected}
            onSelect={(id) => setSelected(selected === id ? null : id)}
          />
        )}

        {chosen && chosenProgress && (
          <div className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-heading text-base font-semibold">{chosen.name}</h3>
                {chosen.description && <p className="text-muted-foreground">{chosen.description}</p>}
              </div>
              <Button
                size="sm"
                disabled={busy !== null || chosenProgress.questionCount === 0}
                onClick={() => start('skill', () => api<AttemptView>(`/skills/${chosen.id}/practice`, json('POST', {})))}
              >
                {busy === 'skill' ? 'Opening…' : 'Practice this skill'}
              </Button>
            </div>
            <p>
              <strong>{PHASE_LABEL[chosenProgress.phase]}.</strong> {PHASE_HELP[chosenProgress.phase]}
              {chosenProgress.phase !== 'learn' && chosenProgress.masteredAt && (
                <> Mastered {new Date(chosenProgress.masteredAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.</>
              )}
            </p>
            {(chosenProgress.week !== null || chosenProgress.examShare !== null || !chosenProgress.inPlan) && (
              <p className="text-muted-foreground">
                {chosenProgress.week !== null && `Taught in week ${chosenProgress.week}. `}
                {chosenProgress.examShare !== null && `About ${Math.round(chosenProgress.examShare * 100)}% of the exam. `}
                {!chosenProgress.inPlan &&
                  (plan?.mode === 'cram' ? "The next exam doesn't cover it, so cram mode leaves it out." : "The class hasn't reached it yet, so it isn't offered until then.")}
              </p>
            )}
            {chosenProgress.evidence > 0 && (
              <p>
                {pct(chosenProgress.known)} sure you know it ({pct(mastered)} counts as mastered), from{' '}
                {chosenProgress.evidence} checked {chosenProgress.evidence === 1 ? 'step' : 'steps'},{' '}
                {chosenProgress.correct} right on the first try.
              </p>
            )}
            {chosenProgress.due && (
              <p>
                Next review: {whenDue(chosenProgress.due)}
                {chosenProgress.reviews > 1 && ` · ${chosenProgress.reviews} reviews so far`}
                {chosenProgress.lapses > 0 && `, ${chosenProgress.lapses} missed`}.
              </p>
            )}
            {chosenProgress.confidentMiss && (
              <p className="text-amber-700 dark:text-amber-300">
                Last time you felt sure but a step was wrong. That often means a misunderstanding worth a closer look.
              </p>
            )}
            {chosen.requires.length > 0 && (
              <p className="text-muted-foreground">
                Builds on:{' '}
                {chosen.requires.map((id, i) => (
                  <span key={id}>
                    {i > 0 && ', '}
                    <button className="underline underline-offset-2 hover:text-foreground" onClick={() => jumpTo(id)}>
                      {name(id)}
                    </button>{' '}
                    ({PHASE_LABEL[byId.get(id)?.phase ?? 'new'].toLowerCase()})
                  </span>
                ))}
              </p>
            )}
            <p className="text-muted-foreground">
              {chosenProgress.questionCount === 0
                ? 'No reviewed question in your bank uses this skill yet.'
                : `${chosenProgress.questionCount} ${chosenProgress.questionCount === 1 ? 'question uses' : 'questions use'} it.`}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}

function Legend() {
  const items: { phase: Phase; label: string }[] = [
    { phase: 'new', label: 'Not practiced' },
    { phase: 'learn', label: 'Learning (cracked)' },
    { phase: 'secure', label: 'Mastered' },
    { phase: 'maintain', label: 'Lasting' },
  ]
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.phase} className="flex items-center gap-1">
          <span className={`inline-block size-3 rounded-sm border-2 ${PHASE_STYLE[i.phase]}`} />
          {i.label}
        </li>
      ))}
      <li className="flex items-center gap-1">
        <Clock className="size-3" /> Review due
      </li>
      <li className="flex items-center gap-1">
        <AlertTriangle className="size-3" /> Sure but wrong last time
      </li>
      <li className="flex items-center gap-1">
        <Sparkles className="size-3" /> Repaired this week
      </li>
      <li className="flex items-center gap-1">
        <span className="inline-block size-3 rounded-sm border-2 border-dashed bg-muted opacity-50" /> Not in this mode yet
      </li>
    </ul>
  )
}

/** A jagged line across a block that isn't solid yet. */
function Crack() {
  return (
    <svg
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 size-full text-amber-400/70"
      aria-hidden
    >
      <polyline points="82,0 76,12 86,19 74,29 80,40" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const UNSORTED = 'Not sorted into a unit'
const unitOf = (s: Skill | undefined) => s?.unit || UNSORTED

type Unit = { name: string; skills: Skill[] }

/** Skills grouped by unit, foundations first, both within and across units. */
function groupUnits(skills: Skill[]): Unit[] {
  const byUnit = new Map<string, Skill[]>()
  for (const s of skills) {
    const key = unitOf(s)
    if (!byUnit.has(key)) byUnit.set(key, [])
    byUnit.get(key)!.push(s)
  }
  const avg = (list: Skill[]) => list.reduce((n, s) => n + s.layer, 0) / list.length
  return [...byUnit.entries()]
    .map(([name, list]) => ({ name, skills: list.sort(bySkillOrder) }))
    .sort((a, b) => Number(a.name === UNSORTED) - Number(b.name === UNSORTED) || avg(a.skills) - avg(b.skills))
}

/** Runs a state change as an animated zoom where the browser supports view transitions. */
function zoom(change: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    doc.startViewTransition(() => flushSync(change))
  } else {
    change()
  }
}

/**
 * The course as a map of units, each a block holding its skills. Zoomed out,
 * every skill is a small tile colored by phase, so cracks show from afar.
 * Zoomed into a unit, each skill is a full block with its mastery.
 */
function SkillMap({
  units,
  byId,
  open,
  onOpen,
  selected,
  onSelect,
}: {
  units: Unit[]
  byId: Map<string, SkillProgress>
  open: string | null
  onOpen: (unit: string | null) => void
  selected: string | null
  onSelect: (id: string) => void
}) {
  const phase = (id: string) => byId.get(id)?.phase ?? 'new'
  const openIndex = units.findIndex((u) => u.name === open)
  const unit = units[openIndex]

  if (unit) {
    return (
      <div
        className="flex flex-col gap-3 rounded-xl border-2 p-3"
        style={{ viewTransitionName: `unit-${openIndex}` }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => onOpen(null)}>
            <ArrowLeft /> All units
          </Button>
          <h3 className="font-heading text-base font-semibold">{unit.name}</h3>
          <span className="text-xs text-muted-foreground">{summary(unit, phase)}</span>
        </div>
        <p className="text-xs text-muted-foreground">Foundations first.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {unit.skills.map((s) => {
            const p = byId.get(s.id)
            const ph = phase(s.id)
            return (
              <button
                key={s.id}
                onClick={() => onSelect(s.id)}
                aria-pressed={selected === s.id}
                title={`${s.name}: ${PHASE_LABEL[ph]}`}
                className={`relative flex min-h-16 flex-col justify-between gap-1 overflow-hidden rounded-md border-2 px-2 py-1.5 text-left text-xs leading-tight ${PHASE_STYLE[ph]} ${
                  selected === s.id ? 'ring-2 ring-foreground ring-offset-1' : ''
                } ${p && !p.inPlan ? 'bg-muted opacity-50' : ''}`}
              >
                {ph === 'learn' && <Crack />}
                <span className="relative font-medium">{s.name}</span>
                <span className="relative flex items-center gap-1 opacity-80">
                  {p && !p.inPlan && p.week !== null ? `Week ${p.week}` : p && p.evidence > 0 ? pct(p.known) : 'Not practiced'}
                  {p?.overdue && <Clock className="size-3" aria-label="Review due" />}
                  {p?.confidentMiss && <AlertTriangle className="size-3" aria-label="Sure but wrong last time" />}
                  {p?.repairedThisWeek && <Sparkles className="size-3" aria-label="Repaired this week" />}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {units.map((u, i) => {
        const learning = u.skills.some((s) => phase(s.id) === 'learn')
        const due = u.skills.some((s) => byId.get(s.id)?.overdue)
        const solid = u.skills.every((s) => phase(s.id) === 'secure' || phase(s.id) === 'maintain')
        return (
          <button
            key={u.name}
            onClick={() => onOpen(u.name)}
            style={{ viewTransitionName: `unit-${i}` }}
            className={`flex flex-col gap-2 rounded-xl border-2 p-3 text-left hover:bg-muted/40 ${
              learning ? 'border-amber-300' : solid ? 'border-emerald-400' : ''
            }`}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="text-sm font-semibold leading-tight">{u.name}</span>
              {due && <Clock className="mt-0.5 size-3.5 shrink-0" aria-label="A review is due" />}
            </span>
            <span className="flex flex-wrap gap-1" aria-hidden>
              {u.skills.map((s) => (
                <span
                  key={s.id}
                  title={s.name}
                  className={`relative size-5 overflow-hidden rounded-sm border-2 ${PHASE_STYLE[phase(s.id)]} ${
                    byId.get(s.id)?.inPlan === false ? 'bg-muted opacity-30' : ''
                  }`}
                >
                  {phase(s.id) === 'learn' && <Crack />}
                </span>
              ))}
            </span>
            <span className="text-xs text-muted-foreground">{summary(u, phase)}</span>
          </button>
        )
      })}
    </div>
  )
}

function summary(unit: Unit, phase: (id: string) => Phase) {
  const count = (...p: Phase[]) => unit.skills.filter((s) => p.includes(phase(s.id))).length
  const mastered = count('secure', 'maintain')
  const learning = count('learn')
  return `${mastered} of ${unit.skills.length} mastered${learning ? ` · ${learning} cracked` : ''}`
}

const MODES: { mode: StudyMode; label: string; help: string }[] = [
  { mode: 'study_along', label: 'Study along', help: 'Follow the class week by week, with reviews of earlier weeks.' },
  { mode: 'cram', label: 'Cram', help: 'Everything the next exam covers, ranked by what it\'s worth and what you still miss.' },
]

/** The study mode switch, and what the mode is doing right now. */
function ModeCard({
  mode,
  plan,
  busy,
  onMode,
  onPlan,
}: {
  mode: StudyMode
  plan: PlanSummary | null
  busy: boolean
  onMode: (mode: StudyMode) => void
  onPlan: () => void
}) {
  const exam = plan?.exam
  const examLine = exam
    ? `${exam.name} is ${exam.daysLeft === 0 ? 'today' : exam.daysLeft === 1 ? 'tomorrow' : `in ${exam.daysLeft} days (${shortDate(exam.date)})`}${
        exam.throughWeek ? `, covering weeks 1 to ${exam.throughWeek}` : ''
      }. Reviews are timed to land before it.`
    : null

  let status: string | null = null
  if (plan && mode === 'study_along') {
    const week = plan.currentWeek
    status = !plan.hasSyllabus
      ? 'Add your syllabus (optional) and practice follows the class week by week. Until then, every skill is open.'
      : week
        ? `Week ${week.week} of ${plan.weekCount}${week.title ? `: ${week.title}` : ''}.${
            plan.heldBack ? ` ${plan.heldBack} ${plan.heldBack === 1 ? 'skill comes' : 'skills come'} later in the course.` : ''
          }`
        : plan.heldBack
          ? "The first syllabus week hasn't started yet (or the weeks have no dates)."
          : null
  } else if (plan && mode === 'cram') {
    status = `${exam ? '' : 'No exam date yet: add one to time reviews before it. '}${weightSourceText(plan.weightSource)}${
      plan.heldBack ? ` ${plan.heldBack} ${plan.heldBack === 1 ? 'skill isn\'t' : 'skills aren\'t'} on the next exam.` : ''
    }`
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="radiogroup" aria-label="Study mode" className="inline-flex rounded-lg border p-0.5">
          {MODES.map((m) => (
            <button
              key={m.mode}
              role="radio"
              aria-checked={mode === m.mode}
              disabled={busy}
              onClick={() => mode !== m.mode && onMode(m.mode)}
              className={`rounded-md px-3 py-1 text-sm font-medium ${
                mode === m.mode ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={onPlan}>
          {plan?.hasSyllabus || exam ? 'Edit plan' : 'Add syllabus or exams'}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{MODES.find((m) => m.mode === mode)!.help}</p>
      {status && <p className="text-sm">{status}</p>}
      {examLine && <p className="text-sm">{examLine}</p>}
    </div>
  )
}
