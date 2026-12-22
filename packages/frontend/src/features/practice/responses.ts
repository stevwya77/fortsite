import type { Stage, StageResponse, Verdict } from '@/lib/api'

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
