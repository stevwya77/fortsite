import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { whenDue } from '@/lib/utils'
import type { PlanSummary, Readiness, ReadinessBasis, Reflection, Reminder, SkillResult } from '@/lib/api'

// Milestone 6: the exam readiness estimate, "crack repaired" moments, specific
// feedback and review reminders. Every number shown here moves only with
// learning: no points for activity, no streaks, nothing ranked against others.

const pct = (n: number) => `${Math.round(n * 100)}%`
const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`

function basisText(basis: ReadinessBasis) {
  return basis === 'weights'
    ? 'Weighted by what each skill is worth on your rubric or past exams.'
    : 'No rubric or past exams with points yet, so every skill your bank can practice counts the same.'
}

/** How the estimate moved since a week ago, without making a drop feel like a penalty. */
function weekChange(r: Readiness) {
  if (r.weekAgo === null) return null
  const change = Math.round(r.score * 100) - Math.round(r.weekAgo * 100)
  if (change > 0) return `Up ${points(change)} from a week ago.`
  if (change === 0) return 'The same as a week ago.'
  return `${points(-change)} lower than a week ago: memories fade a little between reviews. Due reviews bring it back.`
}

/**
 * The exam readiness estimate: each skill's share of the exam times the chance
 * of getting it right today, with where the most points are still to win.
 */
export function ReadinessCard({
  readiness,
  plan,
  onSkill,
}: {
  readiness: Readiness
  plan: PlanSummary | null
  onSkill: (skillId: string) => void
}) {
  const exam = plan?.exam
  const change = weekChange(readiness)
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="font-heading text-lg font-semibold">
            {exam ? `Readiness for ${exam.name}` : 'Course readiness'}
          </h2>
          <p className="text-sm text-muted-foreground">
            About how much of the {exam ? 'exam' : 'course'} you'd get right if {exam ? 'it' : 'an exam on all of it'}{' '}
            were today.{!exam && ' Add an exam date on the Plan tab to aim this at one exam.'}
          </p>
        </div>
        <p className="font-heading text-4xl font-semibold tabular-nums" aria-label={`Readiness ${pct(readiness.score)}`}>
          {pct(readiness.score)}
        </p>
      </div>
      {change && <p className="text-sm">{change}</p>}

      {readiness.units.length > 1 && (
        <ul className="flex flex-col gap-1.5 text-sm" aria-label="Readiness by unit">
          {readiness.units.map((u) => (
            <li key={u.unit} className="grid grid-cols-[minmax(0,13rem)_1fr_auto] items-center gap-2">
              <span className="truncate" title={u.unit}>
                {u.unit}
              </span>
              <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <span className="block h-full rounded-full bg-emerald-500" style={{ width: pct(u.score) }} />
              </span>
              <span className="text-xs tabular-nums text-muted-foreground">
                {pct(u.score)} ready · {pct(u.share)} of the exam
              </span>
            </li>
          ))}
        </ul>
      )}

      {readiness.gains.length > 0 && (
        <p className="text-sm">
          Most to gain:{' '}
          {readiness.gains.map((g, i) => (
            <span key={g.skillId}>
              {i > 0 && (i === readiness.gains.length - 1 ? ' and ' : ', ')}
              <button className="underline underline-offset-2" onClick={() => onSkill(g.skillId)}>
                {g.name}
              </button>{' '}
              <span className="text-muted-foreground">
                ({pct(g.share)} of the exam, {pct(g.chance)} likely right)
              </span>
            </span>
          ))}
          .
        </p>
      )}

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">How this is worked out</summary>
        <p className="mt-1">
          For each skill, its share of the exam times the chance you'd get it right today. That chance comes from your
          first try at each step, and for mastered skills it fades a little between reviews, as memory does.{' '}
          {basisText(readiness.basis)} You've practiced {readiness.practiced} of the {readiness.skillCount} skills it
          counts; the others count as a low guess. It's an estimate to steer practice, not a grade prediction.
        </p>
      </details>
    </div>
  )
}

/** An all-day calendar event for the next reviews, as an .ics file the student saves themselves. */
function calendarFile(courseName: string, courseId: string, next: NonNullable<Reminder['next']>) {
  const day = new Date(next.at)
  const ymd = (d: Date) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const after = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
  const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const skills = `${next.count} ${next.count === 1 ? 'skill comes' : 'skills come'} due for review`
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Fortsite//Review reminder//EN',
    'BEGIN:VEVENT',
    // One event per course and day, so saving it twice updates rather than duplicates in most calendars.
    `UID:reviews-${courseId}-${ymd(day)}@fortsite`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${ymd(day)}`,
    `DTEND;VALUE=DATE:${ymd(after)}`,
    `SUMMARY:${text(`Reviews ready: ${courseName}`)}`,
    `DESCRIPTION:${text(
      `${skills}. Any day from now on works: a review done later is scheduled from the day you do it, and nothing is lost by waiting.`,
    )}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

function saveCalendar(courseName: string, courseId: string, next: NonNullable<Reminder['next']>) {
  const blob = new Blob([calendarFile(courseName, courseId, next)], { type: 'text/calendar' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'review-reminder.ics'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * When reviews are ready, said without guilt: a late review costs nothing, so
 * there's no streak and no warning, only when the next ones come and an
 * optional calendar reminder the student sets for themselves.
 */
export function ReviewReminder({
  reminder,
  courseName,
  courseId,
}: {
  reminder: Reminder
  courseName: string
  courseId: string
}) {
  if (!reminder.due && !reminder.next) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3 text-sm">
      <div className="min-w-0 flex-1">
        {reminder.due > 0 && (
          <p>
            {reminder.due} {reminder.due === 1 ? 'review is' : 'reviews are'} ready.{' '}
            {reminder.waitingDays > 0
              ? `The oldest has waited ${reminder.waitingDays} ${reminder.waitingDays === 1 ? 'day' : 'days'}, and that's fine: each review is scheduled again from the day you do it, so nothing is lost, and there's no need to clear them all at once.`
              : 'Do as many as suit you today; the longest-waiting come first.'}
          </p>
        )}
        {reminder.next && (
          <p className={reminder.due ? 'mt-1 text-muted-foreground' : ''}>
            Next reviews: {whenDue(reminder.next.at)} ({reminder.next.count}{' '}
            {reminder.next.count === 1 ? 'skill' : 'skills'}).
          </p>
        )}
      </div>
      {reminder.next && (
        <Button size="sm" variant="outline" onClick={() => saveCalendar(courseName, courseId, reminder.next!)}>
          <CalendarPlus /> Add to my calendar
        </Button>
      )}
    </div>
  )
}

/** A jagged crack that closes up, for the moment a weak skill reaches mastery. */
function ClosingCrack() {
  return (
    <svg viewBox="0 0 24 40" className="h-10 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden>
      <rect x="2" y="2" width="20" height="36" rx="3" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="2" />
      <polyline className="crack-close text-amber-500" points="14,2 9,13 16,20 8,29 12,38" fill="none" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  )
}

/**
 * The "crack repaired" moments of a finished question: each skill that was
 * being learned and is mastered now, with the specifics of how it got there.
 */
export function RepairedCracks({
  results,
  focusSkill,
  fromSmaller,
}: {
  results: SkillResult[]
  /** For a smaller problem: the skill it was about. */
  focusSkill: string | null
  fromSmaller: boolean
}) {
  const repaired = results.filter((r) => r.repaired)
  if (!repaired.length) return null
  return (
    <ul className="flex flex-col gap-2">
      {repaired.map((r) => (
        <li
          key={r.skillId}
          className="flex items-start gap-3 rounded-lg border border-emerald-400 bg-emerald-50 p-3 text-sm text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100"
        >
          <ClosingCrack />
          <div>
            <p className="font-medium">
              Crack repaired: {r.name}
              {r.again && <span className="font-normal"> (it had slipped, and it's back)</span>}
            </p>
            <p>
              {r.before === null ? 'From nothing' : `From ${pct(r.before)}`} to {pct(r.after)} sure you know it, over{' '}
              {r.steps} checked {r.steps === 1 ? 'step' : 'steps'}.
              {r.due && ` First review ${whenDue(r.due)}.`}
            </p>
            {fromSmaller && focusSkill === r.name && (
              <p className="mt-1">This was what stopped you on the original question. Take it back there.</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Specific notes on how the question went, and how it moved the readiness estimate. */
export function ReflectionNotes({ reflection }: { reflection: Reflection }) {
  const r = reflection.readiness
  const before = r ? Math.round(r.before * 100) : 0
  const after = r ? Math.round(r.after * 100) : 0
  if (!reflection.highlights.length && !(r && after !== before)) return null
  return (
    <div className="flex flex-col gap-1 border-t pt-3 text-sm">
      {reflection.highlights.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {reflection.highlights.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ul>
      )}
      {r && after !== before && (
        <p className="text-muted-foreground">
          {r.exam ? `Readiness for ${r.exam}` : 'Course readiness'}: {before}% → {after}%.
        </p>
      )}
    </div>
  )
}
