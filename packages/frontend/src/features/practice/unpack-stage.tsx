import { useState } from 'react'
import { textareaClass } from '@/components/form'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { Feedback } from './feedback'
import { HintButton } from './hint-button'
import { NextButton } from './next-button'
import { SymbolsSection } from './symbols-section'

export function UnpackStage({
  view,
  onResponse,
  onSaved,
  onChanged,
  onNext,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onSaved: () => void
  onChanged: (v: AttemptView) => void
  onNext: () => void
}) {
  const api = useApi()
  const [goal, setGoal] = useState(view.attempt.goalNote)
  const [givens, setGivens] = useState(view.attempt.givensNote)
  const { busy, error, run } = useAction()
  const saved = !!view.attempt.goalNote && goal === view.attempt.goalNote && givens === view.attempt.givensNote

  async function submit() {
    await run(async () => {
      const { response } = await api<{ response: StageResponse }>(
        `/attempts/${view.attempt.id}/unpack`,
        json('POST', { goal, givens }),
      )
      onResponse(response)
      onSaved()
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm font-medium">
        The goal: what are you asked to find or prove?
        <textarea className={textareaClass} rows={2} value={goal} maxLength={4000} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        The givens: what does the question tell you?
        <textarea className={textareaClass} rows={3} value={givens} maxLength={4000} onChange={(e) => setGivens(e.target.value)} />
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !goal.trim() || !givens.trim()} onClick={submit}>
          {busy ? 'Checking…' : view.tutorAvailable ? 'Save and check my notes' : 'Save my notes'}
        </Button>
        <HintButton view={view} stage="unpack" step={null} onResponse={onResponse} />
      </div>
      <Feedback responses={view.responses.filter((r) => r.stage === 'unpack')} />
      <SymbolsSection view={view} onChanged={onChanged} />
      {saved && <NextButton onClick={onNext}>Next: outline</NextButton>}
    </div>
  )
}
