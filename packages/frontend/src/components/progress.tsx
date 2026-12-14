import { useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { AlertTriangle, ArrowLeft, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { whenDue } from '@/lib/utils'
import { json, useApi, type AttemptView, type Course, type NextItem, type NextUp, type Phase, type Skill, type SkillProgress } from '@/lib/api'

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
}: {
  course: Course
  skills: Skill[]
  onPractice: (attemptId: string) => void
}) {
  const api = useApi()
  const [next, setNext] = useState<NextUp | null>(null)
  const [progress, setProgress] = useState<SkillProgress[] | null>(null)
  const [mastered, setMastered] = useState(0.95)
  const [selected, setSelected] = useState<string | null>(null)
  const [openUnit, setOpenUnit] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [n, p] = await Promise.all([
        api<NextUp>(`/courses/${course.id}/next`),
        api<{ skills: SkillProgress[]; mastered: number }>(`/courses/${course.id}/progress`),
      ])
      setNext(n)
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
  const chosen = selected ? skills.find((s) => s.id === selected) : null
  const chosenProgress = selected ? byId.get(selected) : undefined

  return (
    <section className="flex flex-col gap-8">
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
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!next ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : next.items.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            {next.counts.practicable === 0
              ? 'Nothing to practice yet. Upload an exam under Files, split it, and review its questions.'
              : "You're all caught up: nothing is due and every question has been tried. Come back when a review is due, or practice anything from the bank."}
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {next.items.map((item, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="mr-2 rounded-full border px-1.5 text-xs font-medium">{KIND_LABEL[item.kind]}</span>
                    {item.label ? (
                      <>
                        Question {item.label}
                        {item.topic && <span className="text-muted-foreground"> · {item.topic}</span>}
                      </>
                    ) : (
                      <>A short problem the AI writes for {name(item.skillId!)}</>
                    )}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.reason}</p>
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

      <div className="flex flex-col gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Your skill map</h2>
          <p className="text-sm text-muted-foreground">
            Each block is a unit of the course, filled with the skills it's made of. Cracked skills are ones you're
            still learning; a clock means a review is due. Tap a unit to zoom in, and a skill for details.
          </p>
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
            </p>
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
    .map(([name, list]) => ({ name, skills: list.sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name)) }))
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
                }`}
              >
                {ph === 'learn' && <Crack />}
                <span className="relative font-medium">{s.name}</span>
                <span className="relative flex items-center gap-1 opacity-80">
                  {p && p.evidence > 0 ? pct(p.known) : 'Not practiced'}
                  {p?.overdue && <Clock className="size-3" aria-label="Review due" />}
                  {p?.confidentMiss && <AlertTriangle className="size-3" aria-label="Sure but wrong last time" />}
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
                  className={`relative size-5 overflow-hidden rounded-sm border-2 ${PHASE_STYLE[phase(s.id)]}`}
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
