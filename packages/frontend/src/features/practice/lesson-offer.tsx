import { InlineText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type FocusLesson, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { lessonFor } from './responses'

/** Opens a lesson over the practice screen (see practice.tsx). */
export type OpenLesson = (response: StageResponse, lesson: FocusLesson) => void

/**
 * Offers the short lesson on the mistake in the latest work, if it has one.
 * Quiet after one miss, since it may be a slip, and easier to see after two.
 */
export function LessonOffer({
  view,
  responses,
  onLesson,
}: {
  view: AttemptView
  /** The responses for one stage or solve step. */
  responses: StageResponse[]
  onLesson: OpenLesson
}) {
  const api = useApi()
  const { busy, error, run } = useAction()
  const offer = lessonFor(view, responses)
  if (!offer) return null
  const { response, title, state, needsMore } = offer
  const misses = responses.filter((r) => r.kind === 'submit' && (r.verdict === 'incorrect' || r.verdict === 'partly')).length
  const loud = state === 'open' || (state === 'new' && misses >= 2)

  async function open() {
    await run(async () => {
      const { lesson } = await api<{ lesson: FocusLesson }>(
        `/attempts/${view.attempt.id}/focus`,
        json('POST', { responseId: response.id }),
      )
      onLesson(response, lesson)
    })
  }

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 text-sm ${loud ? 'rounded-md border p-3' : ''}`}>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">
          {state === 'finished'
            ? needsMore
              ? 'You took this lesson earlier.'
              : 'You finished this lesson. Try your work again with it in mind.'
            : state === 'open'
              ? 'You’re partway through this lesson.'
              : 'Try it again, or this might help. About 3 minutes.'}
        </p>
        <p className={loud ? 'font-medium' : ''}>
          <InlineText text={title} />
        </p>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
      <Button variant={loud ? 'default' : state === 'finished' ? 'ghost' : 'outline'} size="sm" disabled={busy} onClick={open}>
        {busy ? 'Opening…' : state === 'finished' ? 'Look back' : state === 'open' ? 'Continue the lesson' : 'Focus on this'}
      </Button>
    </div>
  )
}
