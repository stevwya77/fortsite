import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, X } from 'lucide-react'
import { textareaClass } from '@/components/form'
import { InlineText, RichText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type FocusLesson, type FocusResult, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { VERDICT_LABEL, VERDICT_STYLE } from './responses'

const PARTS: { id: FocusLesson['part']; label: string }[] = [
  { id: 'quick', label: 'Quick question' },
  { id: 'explain', label: 'The idea' },
  { id: 'guided', label: 'One with help' },
  { id: 'alone', label: 'One on your own' },
]

/**
 * Focus Mode: a short lesson on the mistake behind one piece of work, taking
 * over the screen until the student goes back. Nothing in it is scored.
 */
export function FocusLessonScreen({
  view,
  response,
  opened,
  onClose,
}: {
  view: AttemptView
  /** The work the lesson was opened from. */
  response: StageResponse
  opened: FocusLesson
  onClose: () => void
}) {
  const api = useApi()
  const [lesson, setLesson] = useState(opened)
  // The feedback on an answer stays up, with the part it answers, until the student moves on to `next`.
  const [answered, setAnswered] = useState<{ choice: number | null; result: FocusResult; next: FocusLesson } | null>(null)
  const [tried, setTried] = useState<number[]>([])
  const [text, setText] = useState(opened.draft)
  const { busy, error, run } = useAction()
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    window.scrollTo({ top: 0 })
    heading.current?.focus()
  }, [lesson.part, lesson.round])

  const path = `/attempts/${view.attempt.id}/focus/${lesson.mistake}`
  const place = response.step === null ? 'setting up' : `step ${response.step + 1}`
  const line = response.step === null ? null : view.outline?.[response.step]?.outline
  const { part, round, question, problem, explanations } = lesson
  const finished = part === 'done' || answered?.next.part === 'done'

  const show = (next: FocusLesson) => {
    setLesson(next)
    setAnswered(null)
    setTried([])
    setText(next.draft)
  }

  async function answer(input: { choice: number | null } | { text: string }) {
    await run(async () => {
      const res = await api<{ result: FocusResult; lesson: FocusLesson }>(`${path}/answer`, json('POST', { part, ...input }))
      const choice = 'choice' in input ? input.choice : null
      if (choice !== null) setTried((t) => [...t, choice])
      setAnswered({ choice, result: res.result, next: res.lesson })
    })
  }

  async function next() {
    await run(async () => {
      show((await api<{ lesson: FocusLesson }>(`${path}/next`, json('POST', {}))).lesson)
    })
  }

  // Whether the answer moved the lesson on. If not, the same question is still open.
  const settled = answered !== null && (answered.next.part !== part || answered.next.round !== round)

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft /> Back to {place}
        </Button>
      </div>

      <header className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          A short lesson for {place}
          {line && (
            <>
              : <InlineText text={line} />
            </>
          )}
        </p>
        <h2 ref={heading} tabIndex={-1} className="font-heading text-lg font-semibold outline-none">
          {lesson.title}
        </h2>
      </header>

      {!finished && (
        <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {PARTS.map((p) => (
            <li key={p.id} aria-current={p.id === part ? 'step' : undefined} className={p.id === part ? 'font-medium text-foreground' : ''}>
              {p.label}
            </li>
          ))}
        </ol>
      )}

      <article className="flex flex-col gap-4 rounded-xl border bg-card p-4">
        {question && (
          <>
            <RichText text={question.prompt} />
            <ul className="flex flex-col gap-2">
              {question.choices.map((choice, i) => {
                const right = answered?.result.rightChoice === i
                const wrong = !right && tried.includes(i)
                return (
                  <li key={i}>
                    <button
                      disabled={busy || settled || wrong}
                      onClick={() => answer({ choice: i })}
                      className={`flex w-full items-center gap-2 rounded-md border p-3 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 enabled:cursor-pointer enabled:hover:bg-muted ${
                        right ? VERDICT_STYLE.correct : wrong ? 'text-muted-foreground' : ''
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <InlineText text={choice} />
                      </span>
                      {right && <Check className="size-4 shrink-0 text-emerald-600" aria-label="This one" />}
                      {wrong && <X className="size-4 shrink-0" aria-label="Not this one" />}
                    </button>
                  </li>
                )
              })}
            </ul>
            {part === 'quick' && !answered && (
              <div>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => answer({ choice: null })}>
                  I’m not sure
                </Button>
              </div>
            )}
          </>
        )}

        {/* The idea itself, and again when looking back at a finished lesson. */}
        {(part === 'explain' || part === 'done') && (
          <>
            {part === 'explain' && round > 0 && <p className="text-sm font-medium">Here’s another way to see it.</p>}
            <RichText text={explanations[0] ?? ''} />
            {explanations[1] && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  {part === 'explain' && round > 0 ? 'See the first explanation again' : 'Explain it another way'}
                </summary>
                <RichText text={explanations[1]} className="mt-2" />
              </details>
            )}
          </>
        )}

        {problem && (
          <>
            <RichText text={problem} />
            <textarea
              className={textareaClass}
              rows={5}
              value={text}
              maxLength={4000}
              disabled={settled}
              aria-label="Your answer"
              placeholder="In your own words. Type math however you like, such as 3^k >= 2k + 1."
              onChange={(e) => setText(e.target.value)}
            />
            {!settled && (
              <div>
                <Button disabled={busy || !text.trim()} onClick={() => answer({ text })}>
                  {busy ? 'Checking…' : 'Check my answer'}
                </Button>
              </div>
            )}
          </>
        )}

        {answered && (
          <div aria-live="polite" className={`flex flex-col gap-1 rounded-md border p-3 text-sm ${VERDICT_STYLE[noteStyle(answered)]}`}>
            {(answered.choice !== null || part === 'alone') && (
              <p className="text-xs font-medium">{VERDICT_LABEL[answered.result.verdict]}</p>
            )}
            <RichText text={answered.result.feedback} />
          </div>
        )}

        {answered?.next.part === 'done' && (
          <p className="text-sm">
            {answered.next.passed
              ? 'You’ve got the idea. Now take it back to your own work.'
              : 'This one takes more than one lesson, and that’s normal. Take what you have back to your work, or try a smaller problem there.'}
          </p>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="empty:hidden">
          {finished ? (
            <Button onClick={onClose}>Back to {place}</Button>
          ) : part === 'explain' ? (
            <Button disabled={busy} onClick={next}>
              {round > 0 ? 'Next: try a new one' : 'Next: one with help'}
            </Button>
          ) : (
            settled && <Button onClick={() => show(answered.next)}>{nextLabel(answered.next)}</Button>
          )}
        </div>
      </article>

      {part === 'guided' && (
        <Fold label="The idea, if you want to look again">
          <RichText text={explanations[0] ?? ''} />
        </Fold>
      )}
      <Fold label="Your question">
        <RichText text={view.question.prompt} />
      </Fold>
    </section>
  )
}

function nextLabel({ part, round }: FocusLesson) {
  if (part === 'explain') return round > 0 ? 'See it another way' : 'Next: the idea'
  return part === 'guided' ? 'Next: one with help' : 'Next: one on your own'
}

/** "I'm not sure" isn't a wrong answer, so its note isn't shown as one. */
const noteStyle = ({ choice, result }: { choice: number | null; result: FocusResult }) =>
  choice === null && result.rightChoice !== null ? 'unchecked' : result.verdict

function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">{label}</summary>
      <div className="mt-2 rounded-xl border bg-card p-4">{children}</div>
    </details>
  )
}
