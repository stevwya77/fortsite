import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ANSWER_FORMATS } from '@/lib/answers'
import { json, useApi, type AttemptView, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { CONFIDENCE } from './stages'
import { WorkPanel } from './work-panel'

export function CheckStage({
  view,
  onResponse,
  onFinished,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onFinished: (v: AttemptView) => void
}) {
  const api = useApi()
  const [confidence, setConfidence] = useState<number | null>(null)
  const { error, run } = useAction()
  const exact = view.question.answerKind !== 'none'
  const checked = view.responses.some((r) => r.stage === 'check' && r.kind === 'submit')

  async function finish() {
    await run(async () => {
      onFinished(await api<AttemptView>(`/attempts/${view.attempt.id}/finish`, json('POST', { confidence })))
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {exact ? (
        <WorkPanel
          view={view}
          stage="check"
          step={null}
          onResponse={onResponse}
          mono
          noPhoto
          label={`Your final ${view.question.answerKind === 'regex' ? 'regex' : view.question.answerKind.toUpperCase()}. It's checked exactly against the answer key.`}
          placeholder={view.question.answerKind === 'regex' ? '(a ∪ b)*ab' : ANSWER_FORMATS.automaton.replace(/^alphabet.*\n/, '')}
        />
      ) : (
        <WorkPanel
          view={view}
          stage="check"
          step={null}
          onResponse={onResponse}
          label="Your final answer, and how it meets the goal"
          placeholder="My answer is … It answers the goal because …"
        />
      )}
      {checked && (
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
          <p className="text-sm font-medium">How sure are you of your answer?</p>
          <div className="flex flex-wrap gap-2">
            {CONFIDENCE.map((label, i) => (
              <Button key={label} variant={confidence === i + 1 ? 'default' : 'outline'} size="sm" onClick={() => setConfidence(i + 1)}>
                {label}
              </Button>
            ))}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div>
            <Button disabled={confidence === null} onClick={finish}>
              Finish this question
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
