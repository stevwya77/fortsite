import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { InlineText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { VerdictIcon } from './feedback'
import type { OpenLesson } from './lesson-offer'
import { latestSubmit, lessonFor } from './responses'
import { WorkPanel } from './work-panel'

export function SolveStage({
  view,
  onResponse,
  onLesson,
  onOpen,
  onNext,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onLesson: OpenLesson
  onOpen: (attemptId: string) => void
  onNext: () => void
}) {
  const api = useApi()
  const [branching, setBranching] = useState<number | null>(null)
  const { error, run } = useAction()

  async function smaller(step: number) {
    setBranching(step)
    const ok = await run(async () => {
      const res = await api<AttemptView>(`/attempts/${view.attempt.id}/smaller`, json('POST', { step }))
      onOpen(res.attempt.id)
    })
    if (!ok) setBranching(null)
  }

  const steps = view.outline ?? []
  const verdictOf = (i: number) => latestSubmit(view.responses, 'solve', i)?.verdict ?? null
  // Pick up at the first step that isn't right yet.
  const [current, setCurrent] = useState(() => Math.max(0, steps.findIndex((_, i) => verdictOf(i) !== 'correct')))
  const last = current >= steps.length - 1

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {/* Every step stays mounted so unsent work survives moving between them. */}
      {steps.map((s, i) => {
        const responses = view.responses.filter((r) => r.stage === 'solve' && r.step === i)
        // One suggestion at a time: if there's a lesson for this step, it comes first, then another try.
        const lesson = lessonFor(view, responses)
        const struggling = lesson
          ? lesson.needsMore
          : responses.filter((r) => r.kind === 'submit' && r.verdict === 'incorrect').length >= 2
        return (
          <article key={i} className={`flex flex-col gap-3 rounded-xl border bg-card p-3 ${i === current ? '' : 'hidden'}`}>
            <header className="flex items-start gap-2">
              <VerdictIcon verdict={verdictOf(i)} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">
                  Step {i + 1} of {steps.length}
                </p>
                <p className="text-sm font-medium">
                  <InlineText text={s.outline} />
                </p>
                {s.skills.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {s.skills.map((k) => (
                      <span key={k.id} className="rounded-full border px-2 py-0.5 text-xs">
                        {k.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </header>
            <WorkPanel view={view} stage="solve" step={i} onResponse={onResponse} onLesson={onLesson} placeholder="Your work for this step" compact />
            {view.attempt.depth < 2 && (view.tutorAvailable || s.skills.length > 0) && (
              <div className={`flex flex-wrap items-center gap-2 text-sm ${struggling ? '' : 'text-muted-foreground'}`}>
                {struggling && <span>This step is tough. A smaller problem on the same skill can help.</span>}
                <Button variant={struggling ? 'outline' : 'ghost'} size="sm" disabled={branching !== null} onClick={() => smaller(i)}>
                  {branching === i ? 'Finding one…' : 'Try a smaller problem first'}
                </Button>
              </div>
            )}
          </article>
        )
      })}
      <div className="flex flex-wrap gap-2">
        {current > 0 && (
          <Button variant="ghost" onClick={() => setCurrent(current - 1)}>
            <ArrowLeft /> Step {current}
          </Button>
        )}
        <Button variant="outline" onClick={last ? onNext : () => setCurrent(current + 1)}>
          {last ? 'Next: check the answer' : `Next: step ${current + 2}`}
        </Button>
      </div>
    </div>
  )
}
