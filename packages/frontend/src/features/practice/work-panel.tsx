import { useRef, useState } from 'react'
import { Camera, X } from 'lucide-react'
import { textareaClass } from '@/components/form'
import { Button } from '@/components/ui/button'
import { useApi, type AttemptView, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { Feedback } from './feedback'
import { HintButton } from './hint-button'
import { LessonOffer, type OpenLesson } from './lesson-offer'
import { latestSubmit } from './responses'

/** Typed work and/or a photo of handwriting for one stage or step, with the feedback on it. */
export function WorkPanel({
  view,
  stage,
  step,
  onResponse,
  onLesson,
  placeholder,
  label,
  compact,
  mono,
  noPhoto,
}: {
  view: AttemptView
  stage: 'setup' | 'solve' | 'check'
  step: number | null
  onResponse: (r: StageResponse) => void
  /** Left out where work has no lessons, on the final answer. */
  onLesson?: OpenLesson
  placeholder?: string
  label?: string
  compact?: boolean
  mono?: boolean
  noPhoto?: boolean
}) {
  const api = useApi()
  // Coming back to work that isn't right yet, start from what was sent rather than an empty box.
  const [text, setText] = useState(() => {
    const last = latestSubmit(view.responses, stage, step)
    return last && last.verdict !== 'correct' ? last.text : ''
  })
  const [photo, setPhoto] = useState<File | null>(null)
  const { busy, error, run } = useAction()
  const fileInput = useRef<HTMLInputElement>(null)
  const responses = view.responses.filter((r) => r.stage === stage && r.step === step)

  async function submit() {
    const form = new FormData()
    form.append('stage', stage)
    if (step !== null) form.append('step', String(step))
    form.append('text', text)
    if (photo) form.append('photo', photo)
    await run(async () => {
      const { response } = await api<{ response: StageResponse }>(`/attempts/${view.attempt.id}/work`, {
        method: 'POST',
        body: form,
      })
      onResponse(response)
      setPhoto(null)
      if (fileInput.current) fileInput.current.value = ''
    })
  }

  return (
    <div className="flex flex-col gap-2">
      {label && <p className="text-sm font-medium">{label}</p>}
      <textarea
        className={`${textareaClass} ${mono ? 'font-mono' : ''}`}
        rows={compact ? 2 : mono ? 7 : 4}
        value={text}
        placeholder={placeholder}
        maxLength={20000}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        {!noPhoto && (
          <>
            <input
              ref={fileInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="hidden"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
              <Camera /> {photo ? 'Change photo' : 'Add a photo of your work'}
            </Button>
            {photo && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {photo.name}
                <button aria-label="Remove photo" onClick={() => (setPhoto(null), fileInput.current && (fileInput.current.value = ''))}>
                  <X className="size-3" />
                </button>
              </span>
            )}
          </>
        )}
        <Button size="sm" disabled={busy || (!text.trim() && !photo)} onClick={submit}>
          {busy ? 'Checking…' : stage === 'solve' ? 'Check this step' : 'Check'}
        </Button>
        <HintButton view={view} stage={stage} step={step} onResponse={onResponse} />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Feedback responses={responses} />
      {onLesson && <LessonOffer view={view} responses={responses} onLesson={onLesson} />}
    </div>
  )
}
