import type { AttemptView, Stage, StageResponse, Verdict } from '@/lib/api'

/** The latest answer sent for one stage or solve step, if any. */
export function latestSubmit(responses: StageResponse[], stage: Stage, step: number | null) {
  return responses.findLast((r) => r.stage === stage && r.step === step && r.kind === 'submit')
}

/** The latest piece of work sent for one stage or solve step, if any. */
export function latestWork(responses: StageResponse[], stage: Stage, step: number | null) {
  return responses.findLast(
    (r) => r.stage === stage && r.step === step && r.kind === 'submit' && (r.text || r.photoUrl),
  )
}

/** The Focus Mode lesson for the latest work in `responses`, and how far it got, if that work has one. */
export function lessonFor(view: AttemptView, responses: StageResponse[]) {
  const response = responses.findLast((r) => r.kind === 'submit')
  if (!response?.lesson) return null
  const { mistake, title } = response.lesson
  const opened = view.lessons.find((l) => l.mistake === mistake)
  const finishedAt = opened?.finishedAt
  return {
    response,
    title,
    state: !opened ? ('new' as const) : finishedAt ? ('finished' as const) : ('open' as const),
    /** The lesson wasn't enough: it ended without the idea, or this work came after it. */
    needsMore: !!finishedAt && (opened.passed === false || response.createdAt > finishedAt),
  }
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  correct: 'Correct',
  partly: 'Partly there',
  incorrect: 'Not yet',
  unchecked: 'Not checked',
}
export const VERDICT_STYLE: Record<Verdict, string> = {
  correct: 'border-emerald-600/50 bg-emerald-50 dark:bg-emerald-950/30',
  partly: 'border-amber-500/50 bg-amber-50 dark:bg-amber-950/30',
  incorrect: 'border-red-500/50 bg-red-50 dark:bg-red-950/30',
  unchecked: 'border-border bg-muted/40',
}
