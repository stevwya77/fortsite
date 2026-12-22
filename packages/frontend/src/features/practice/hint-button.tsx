import { Lightbulb } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type Stage, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'

export function HintButton({
  view,
  stage,
  step,
  onResponse,
}: {
  view: AttemptView
  stage: Exclude<Stage, 'done'>
  step: number | null
  onResponse: (r: StageResponse) => void
}) {
  const api = useApi()
  const { busy, error, run } = useAction()
  if (!view.tutorAvailable) return null
  const used = view.responses.filter((r) => r.kind === 'hint' && r.stage === stage && r.step === step).length
  if (used >= 3) return <span className="text-xs text-muted-foreground">No hints left here</span>

  async function ask() {
    await run(async () => {
      const { response } = await api<{ response: StageResponse }>(
        `/attempts/${view.attempt.id}/hint`,
        json('POST', { stage, step }),
      )
      onResponse(response)
    })
  }

  return (
    <>
      <Button variant="ghost" size="sm" disabled={busy} onClick={ask}>
        <Lightbulb /> {busy ? 'Thinking…' : used ? `Another hint (${3 - used} left)` : 'Hint'}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </>
  )
}
