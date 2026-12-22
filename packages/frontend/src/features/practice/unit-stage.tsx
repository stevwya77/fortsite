import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { NextButton } from './next-button'
import { VERDICT_LABEL, VERDICT_STYLE } from './responses'

/**
 * Before stage 1: check off which units the question uses. Checked at once
 * by code; one try, then the right units are shown.
 */
export function UnitStage({
  view,
  unit,
  onChanged,
  onNext,
}: {
  view: AttemptView
  unit: NonNullable<AttemptView['unit']>
  onChanged: (v: AttemptView) => void
  onNext: () => void
}) {
  const api = useApi()
  const [picked, setPicked] = useState<string[]>(unit.picked ?? [])
  const { busy, error, run } = useAction()
  const answer = unit.answer
  const toggle = (u: string) => setPicked((p) => (p.includes(u) ? p.filter((x) => x !== u) : [...p, u]))

  async function check() {
    await run(async () => {
      const res = await api<{ view: AttemptView }>(`/attempts/${view.attempt.id}/unit`, json('POST', { units: picked }))
      onChanged(res.view)
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="grid gap-2 sm:grid-cols-2">
        {unit.choices.map((u) => {
          const on = picked.includes(u)
          const inAnswer = answer?.includes(u)
          const mark = !answer ? null : on ? (inAnswer ? 'right' : 'wrong') : inAnswer ? 'missed' : null
          return (
            <li key={u}>
              <label
                className={`flex h-full items-center gap-2 rounded-md border p-2 text-sm ${
                  answer ? '' : 'cursor-pointer hover:bg-muted'
                } ${
                  mark === 'right'
                    ? 'border-green-600 bg-green-50 dark:bg-green-950/40'
                    : mark === 'wrong'
                      ? 'border-destructive bg-destructive/5'
                      : mark === 'missed'
                        ? 'border-dashed border-green-600'
                        : on
                          ? 'border-foreground'
                          : ''
                }`}
              >
                <input type="checkbox" className="size-4" checked={on} disabled={!!answer || busy} onChange={() => toggle(u)} />
                <span className="flex-1">{u}</span>
                {mark === 'right' && <Check className="size-4 text-green-700" aria-label="Right" />}
                {mark === 'wrong' && <X className="size-4 text-destructive" aria-label="Not part of it" />}
                {mark === 'missed' && <span className="text-xs text-green-700">also this one</span>}
              </label>
            </li>
          )
        })}
      </ul>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {answer ? (
        <>
          {unit.verdict && (
            <div className={`flex flex-col gap-1 rounded-md border p-2 text-sm ${VERDICT_STYLE[unit.verdict]}`}>
              <p className="text-xs font-medium">{VERDICT_LABEL[unit.verdict]}</p>
              <p>{unit.feedback}</p>
            </div>
          )}
          <NextButton onClick={onNext}>Next: unpack</NextButton>
        </>
      ) : (
        <div>
          <Button disabled={busy || !picked.length} onClick={check}>
            {busy ? 'Checking…' : 'Check my units'}
          </Button>
        </div>
      )}
    </div>
  )
}
