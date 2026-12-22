import { ReflectionNotes, RepairedCracks } from '@/components/engagement'
import { InlineText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type SkillResult } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { pct, whenDue } from '@/lib/utils'
import { VerdictIcon } from './feedback'
import { latestSubmit, VERDICT_LABEL } from './responses'
import { CONFIDENCE } from './stages'

/** Where this question sits in a study session started from Home. */
export type SessionRun = {
  number: number
  total: number
  /** Opens the session's next question. Null on the last one. */
  onNext: (() => Promise<void>) | null
}

/** The end of a question: what went well, what to look at again, and where to go next. */
export function Summary({
  view,
  onOpen,
  onExit,
  backLabel,
  session,
}: {
  view: AttemptView
  onOpen: (id: string) => void
  onExit: () => void
  backLabel: string
  session?: SessionRun
}) {
  const api = useApi()
  const { busy, error, run } = useAction()
  const { attempt, responses, outline } = view
  const hints = responses.filter((r) => r.kind === 'hint').length
  const stepVerdict = (i: number) => latestSubmit(responses, 'solve', i)?.verdict ?? null
  const finalCheck = latestSubmit(responses, 'check', null)
  const firstOutline = responses.find((r) => r.stage === 'outline')

  async function again() {
    const res = await api<AttemptView>(`/questions/${view.question.id}/attempts`, json('POST', { fresh: true }))
    onOpen(res.attempt.id)
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <h3 className="font-heading text-lg font-semibold">Question done</h3>
      <ul className="flex flex-col gap-1 text-sm">
        <li>
          Outline:{' '}
          {attempt.outlineRevealed
            ? 'you looked at it this time.'
            : firstOutline?.verdict === 'correct'
              ? 'right on the first try.'
              : 'you got there after a few tries.'}
        </li>
        {outline?.map((s, i) => (
          <li key={i} className="flex items-start gap-2">
            <VerdictIcon verdict={stepVerdict(i)} />
            <span>
              Step {i + 1}: <InlineText text={s.outline} />
            </span>
          </li>
        ))}
        <li>Final answer: {finalCheck ? VERDICT_LABEL[finalCheck.verdict].toLowerCase() : 'not checked'}.</li>
        <li>
          Hints used: {hints}. You felt {CONFIDENCE[(attempt.confidence ?? 1) - 1]!.toLowerCase()}.
        </li>
      </ul>
      {view.skillResults && (
        <RepairedCracks
          results={view.skillResults}
          focusSkill={attempt.focusSkill}
          fromSmaller={attempt.parentAttemptId !== null}
        />
      )}
      {view.reflection && <ReflectionNotes reflection={view.reflection} />}
      {view.skillResults && view.skillResults.length > 0 && <SkillResults results={view.skillResults} />}
      <div className="flex flex-wrap gap-2">
        {attempt.parentAttemptId ? (
          <Button onClick={() => onOpen(attempt.parentAttemptId!)}>Back to the original question</Button>
        ) : session?.onNext ? (
          <>
            <Button disabled={busy} onClick={() => run(session.onNext!)}>
              {busy ? 'Opening…' : `Next question (${session.number + 1} of ${session.total})`}
            </Button>
            <Button variant="outline" onClick={onExit}>
              Stop here
            </Button>
          </>
        ) : (
          <Button onClick={onExit}>{session ? 'Finish session' : backLabel}</Button>
        )}
        <Button variant="outline" onClick={again}>
          Practice this question again
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

/**
 * How each skill moved with this question, specifically: which ones are
 * now mastered, and when each comes back for review.
 */
function SkillResults({ results }: { results: SkillResult[] }) {
  return (
    <div className="flex flex-col gap-1 border-t pt-3 text-sm">
      <p className="font-medium">Skills</p>
      <ul className="flex flex-col gap-1">
        {results.map((r) => (
          <li key={r.skillId}>
            {r.name}: {r.before === null ? `first practice, now ${pct(r.after)}` : `${pct(r.before)} → ${pct(r.after)}`}
            {r.repaired ? (
              <strong className="text-emerald-700 dark:text-emerald-300"> · crack repaired</strong>
            ) : r.mastered ? (
              <strong className="text-emerald-700 dark:text-emerald-300"> · mastered</strong>
            ) : r.phase === 'learn' ? (
              ' · still learning'
            ) : null}
            {r.due && r.phase !== 'learn' && <span className="text-muted-foreground"> · next review {whenDue(r.due)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
