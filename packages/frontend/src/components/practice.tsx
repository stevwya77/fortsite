import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, Camera, Check, CircleDashed, GripVertical, Lightbulb, Pin, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { textareaClass } from '@/components/form'
import { InlineText, RichText } from '@/components/rich-text'
import { ANSWER_FORMATS } from '@/lib/answers'
import { whenDue } from '@/lib/utils'
import { json, useApi, type AttemptView, type SkillResult, type Stage, type StageResponse, type Verdict } from '@/lib/api'

const STAGES: { id: Exclude<Stage, 'done'>; label: string; blurb: string }[] = [
  { id: 'unit', label: 'Unit', blurb: 'Before you start: which units does this question use? Check every one, including earlier units it builds on.' },
  { id: 'unpack', label: 'Unpack', blurb: 'In your own words: what is the question asking for, and what does it give you?' },
  { id: 'outline', label: 'Outline', blurb: 'Build the plan before doing any math.' },
  { id: 'setup', label: 'Set up', blurb: 'Plug the givens into the plan: values into formulas, or for a proof, the assumptions and definitions written out.' },
  { id: 'solve', label: 'Solve', blurb: 'Work each step. Check them one at a time, typed or as a photo of your handwriting.' },
  { id: 'check', label: 'Check', blurb: 'Compare your answer with the goal you wrote down. Does it answer exactly what was asked?' },
]

const CONFIDENCE = ['Guessing', 'Unsure', 'Fairly sure', 'Certain']

/**
 * Works one question in five stages. The goal and givens from stage 1 stay
 * pinned at the side, and the outline joins them once it's in order.
 */
export function Practice({
  attemptId,
  onOpen,
  onExit,
  backLabel = 'Back to the bank',
}: {
  attemptId: string
  backLabel?: string
  /** Opens another attempt: a smaller problem, or back to the parent. */
  onOpen: (attemptId: string) => void
  onExit: () => void
}) {
  const api = useApi()
  const [view, setView] = useState<AttemptView | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView(await api<AttemptView>(`/attempts/${attemptId}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, attemptId])

  useEffect(() => {
    load()
  }, [load])

  if (!view) return <p className="text-sm text-muted-foreground">{error ?? 'Loading…'}</p>

  const { attempt, question } = view
  const finished = attempt.stage === 'done'

  async function goTo(stage: Stage) {
    setError(null)
    try {
      setView(await api<AttemptView>(`/attempts/${attemptId}/stage`, json('POST', { stage })))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const addResponse = (r: StageResponse) => setView((v) => v && { ...v, responses: [...v.responses, r] })
  const canEnter = (stage: Stage) =>
    stage === 'unit'
      ? !!view.unit
      : !attempt.unitPending &&
        (stage === 'unpack' || (!!attempt.goalNote && !!attempt.givensNote && (stage === 'outline' || attempt.outlineDone)))
  const openChild = view.children.find((c) => !c.finishedAt)

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-muted-foreground">
          {attempt.depth > 0 ? (
            <>
              Smaller problem{attempt.focusSkill && <> for <strong className="text-foreground">{attempt.focusSkill}</strong></>}
              {attempt.depth > 1 && ' (two levels deep)'}
            </>
          ) : attempt.focusSkill ? (
            <>
              Drilling <strong className="text-foreground">{attempt.focusSkill}</strong>
            </>
          ) : (
            'Practice'
          )}
        </div>
        <div className="flex gap-2">
          {attempt.parentAttemptId && (
            <Button variant="outline" size="sm" onClick={() => onOpen(attempt.parentAttemptId!)}>
              Back to the original question
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onExit}>
            {backLabel}
          </Button>
        </div>
      </div>

      <article className="flex flex-col gap-2 rounded-lg border p-4">
        <p className="text-xs text-muted-foreground">
          Question {question.label}
          {question.points !== null && ` · ${question.points} points`}
          {/* The topic would give away the unit step's answer. */}
          {question.topic && !attempt.unitPending && ` · ${question.topic}`}
          {question.origin === 'practice' && ' · written by the AI'}
        </p>
        <RichText text={question.prompt} />
      </article>

      {openChild && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
          <span>
            You started a smaller problem (question {openChild.label}) for step {(openChild.parentStep ?? 0) + 1}.
          </span>
          <Button size="sm" variant="outline" onClick={() => onOpen(openChild.id)}>
            Continue it
          </Button>
        </div>
      )}

      {!finished && (
        <nav className="flex flex-wrap gap-1" aria-label="Stages">
          {STAGES.filter((s) => s.id !== 'unit' || view.unit).map((s) => {
            const current = attempt.stage === s.id
            const enabled = canEnter(s.id)
            return (
              <button
                key={s.id}
                disabled={!enabled || current}
                onClick={() => goTo(s.id)}
                aria-current={current ? 'step' : undefined}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
                  current ? 'border-foreground bg-foreground text-background' : enabled ? 'hover:bg-muted' : 'opacity-40'
                }`}
              >
                {s.id !== 'unit' && <span className="text-xs">{STAGES.indexOf(s)}</span>} {s.label}
              </button>
            )
          })}
        </nav>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-5 md:grid-cols-[1fr_13rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {finished ? (
            <Summary view={view} onOpen={onOpen} onExit={onExit} backLabel={backLabel} />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                {STAGES.find((s) => s.id === attempt.stage)?.blurb}
                {attempt.stage === 'outline' &&
                  (attempt.withDecoys
                    ? ' Some lines in the bank don’t belong.'
                    : ' Every line in the bank belongs. Next time, some decoys will be mixed in.')}
              </p>
              {attempt.stage === 'unit' && view.unit && (
                <UnitStage view={view} unit={view.unit} onChanged={setView} onNext={() => goTo('unpack')} />
              )}
              {attempt.stage === 'unpack' && (
                <UnpackStage view={view} onResponse={addResponse} onSaved={load} onNext={() => goTo('outline')} />
              )}
              {attempt.stage === 'outline' && (
                <OutlineStage view={view} onResponse={addResponse} onChanged={setView} onNext={() => goTo('setup')} />
              )}
              {attempt.stage === 'setup' && (
                <>
                  <WorkPanel view={view} stage="setup" step={null} onResponse={addResponse} placeholder="Write out the givens, assumptions and definitions you'll use." />
                  <NextButton onClick={() => goTo('solve')}>Next: solve</NextButton>
                </>
              )}
              {attempt.stage === 'solve' && (
                <SolveStage view={view} onResponse={addResponse} onOpen={onOpen} onNext={() => goTo('check')} />
              )}
              {attempt.stage === 'check' && <CheckStage view={view} onResponse={addResponse} onFinished={setView} />}
            </>
          )}
        </div>
        <PinnedNotes view={view} />
      </div>
    </section>
  )
}

/** Stage 1's notes, and the outline once it's done, kept in view for the whole question. */
function PinnedNotes({ view }: { view: AttemptView }) {
  const { attempt, outline } = view
  if (!attempt.goalNote && !attempt.givensNote) return null
  return (
    <aside className="flex flex-col gap-3 order-first self-start rounded-lg border bg-muted/30 p-3 text-sm md:sticky md:top-4 md:order-none">
      <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <Pin className="size-3" /> Your notes
      </p>
      <div>
        <p className="text-xs font-medium">Goal</p>
        <p className="whitespace-pre-wrap">{attempt.goalNote}</p>
      </div>
      <div>
        <p className="text-xs font-medium">Givens</p>
        <p className="whitespace-pre-wrap">{attempt.givensNote}</p>
      </div>
      {outline && (
        <div>
          <p className="text-xs font-medium">Outline</p>
          <ol className="list-decimal pl-4">
            {outline.map((s, i) => (
              <li key={i}>
                <InlineText text={s.outline} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  )
}

/**
 * Before stage 1: check off which units the question uses. Checked at once
 * by code; one try, then the right units are shown.
 */
function UnitStage({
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const answer = unit.answer
  const toggle = (u: string) => setPicked((p) => (p.includes(u) ? p.filter((x) => x !== u) : [...p, u]))

  async function check() {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ view: AttemptView }>(`/attempts/${view.attempt.id}/unit`, json('POST', { units: picked }))
      onChanged(res.view)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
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

function UnpackStage({
  view,
  onResponse,
  onSaved,
  onNext,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onSaved: () => void
  onNext: () => void
}) {
  const api = useApi()
  const [goal, setGoal] = useState(view.attempt.goalNote)
  const [givens, setGivens] = useState(view.attempt.givensNote)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const saved = !!view.attempt.goalNote && goal === view.attempt.goalNote && givens === view.attempt.givensNote

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const { response } = await api<{ response: StageResponse }>(
        `/attempts/${view.attempt.id}/unpack`,
        json('POST', { goal, givens }),
      )
      onResponse(response)
      onSaved()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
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
      {saved && <NextButton onClick={onNext}>Next: outline</NextButton>}
    </div>
  )
}

type Mark = 'right' | 'wrong' | 'extra'

/**
 * Stage 2: tap lines in the bank to add them, then drag (or use the arrows)
 * to put them in order. Decoy lines look just like real ones. The first time
 * through a question there are none; they're mixed in once the student has
 * seen the right order.
 */
function OutlineStage({
  view,
  onResponse,
  onChanged,
  onNext,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onChanged: (v: AttemptView) => void
  onNext: () => void
}) {
  const api = useApi()
  const [chosen, setChosen] = useState<string[]>([])
  const [marks, setMarks] = useState<Mark[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const lineText = (id: string) => view.outlineBank.find((l) => l.id === id)?.outline ?? ''
  const bank = view.outlineBank.filter((l) => !chosen.includes(l.id))
  const edit = (next: string[]) => {
    setChosen(next)
    setMarks(null)
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    edit(arrayMove(chosen, chosen.indexOf(String(active.id)), chosen.indexOf(String(over.id))))
  }

  async function check() {
    setBusy(true)
    setError(null)
    try {
      const res = await api<{ response: StageResponse; marks: Mark[] | null; correct: boolean }>(
        `/attempts/${view.attempt.id}/outline`,
        json('POST', { stepIds: chosen }),
      )
      onResponse(res.response)
      setMarks(res.marks)
      if (res.correct) onChanged(await api<AttemptView>(`/attempts/${view.attempt.id}`))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function reveal() {
    if (!window.confirm('Show the outline? Trying a bit longer helps it stick, but it’s fine to look.')) return
    try {
      onChanged(await api<AttemptView>(`/attempts/${view.attempt.id}/outline/reveal`, { method: 'POST' }))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  if (view.attempt.outlineDone) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          {view.attempt.outlineRevealed ? 'Here’s the outline. It’s pinned at the side.' : 'The outline is in order and pinned at the side.'}
        </p>
        <Feedback responses={view.responses.filter((r) => r.stage === 'outline')} />
        <NextButton onClick={onNext}>Next: set up</NextButton>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Step bank</p>
          {bank.length === 0 && <p className="text-sm text-muted-foreground">Every line is in your outline.</p>}
          {bank.map((l) => (
            <button
              key={l.id}
              onClick={() => edit([...chosen, l.id])}
              className="flex items-start gap-2 rounded-md border bg-background p-2 text-left text-sm hover:bg-muted"
            >
              <Plus className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                <InlineText text={l.outline} />
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">Your outline</p>
          {chosen.length === 0 && (
            <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
              Tap lines in the bank to add them here, then drag to reorder.
            </p>
          )}
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={chosen} strategy={verticalListSortingStrategy}>
              <ol className="flex flex-col gap-2">
                {chosen.map((id, i) => (
                  <SortableLine
                    key={id}
                    id={id}
                    index={i}
                    text={lineText(id)}
                    mark={marks?.[i] ?? null}
                    onUp={i > 0 ? () => edit(arrayMove(chosen, i, i - 1)) : undefined}
                    onDown={i < chosen.length - 1 ? () => edit(arrayMove(chosen, i, i + 1)) : undefined}
                    onRemove={() => edit(chosen.filter((x) => x !== id))}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || chosen.length === 0} onClick={check}>
          {busy ? 'Checking…' : 'Check my order'}
        </Button>
        <HintButton view={view} stage="outline" step={null} onResponse={onResponse} />
        <Button variant="ghost" onClick={reveal}>
          Show me the outline
        </Button>
      </div>
      <Feedback responses={view.responses.filter((r) => r.stage === 'outline')} latestOnly />
    </div>
  )
}

const MARK_STYLE: Record<Mark, string> = {
  right: 'border-emerald-600/60 bg-emerald-50 dark:bg-emerald-950/30',
  wrong: 'border-amber-500/60 bg-amber-50 dark:bg-amber-950/30',
  extra: 'border-red-500/60 bg-red-50 line-through dark:bg-red-950/30',
}
const MARK_LABEL: Record<Mark, string> = { right: 'In the right place', wrong: 'Not in the right place', extra: 'Doesn’t belong' }

function SortableLine({
  id,
  index,
  text,
  mark,
  onUp,
  onDown,
  onRemove,
}: {
  id: string
  index: number
  text: string
  mark: Mark | null
  onUp?: () => void
  onDown?: () => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-1 rounded-md border bg-background p-2 text-sm ${mark ? MARK_STYLE[mark] : ''} ${
        isDragging ? 'z-10 shadow-lg' : ''
      }`}
      title={mark ? MARK_LABEL[mark] : undefined}
    >
      <button
        className="cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
        aria-label={`Drag line ${index + 1}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" />
      </button>
      <span className="w-5 shrink-0 text-xs text-muted-foreground">{index + 1}.</span>
      <span className="min-w-0 flex-1">
        <InlineText text={text} />
      </span>
      <Button variant="ghost" size="icon-xs" aria-label="Move up" disabled={!onUp} onClick={onUp}>
        <ArrowUp />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label="Move down" disabled={!onDown} onClick={onDown}>
        <ArrowDown />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label="Back to the bank" onClick={onRemove}>
        <X />
      </Button>
    </li>
  )
}

function SolveStage({
  view,
  onResponse,
  onOpen,
  onNext,
}: {
  view: AttemptView
  onResponse: (r: StageResponse) => void
  onOpen: (attemptId: string) => void
  onNext: () => void
}) {
  const api = useApi()
  const [branching, setBranching] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function smaller(step: number) {
    setBranching(step)
    setError(null)
    try {
      const res = await api<AttemptView>(`/attempts/${view.attempt.id}/smaller`, json('POST', { step }))
      onOpen(res.attempt.id)
    } catch (err) {
      setError((err as Error).message)
      setBranching(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {view.outline?.map((s, i) => {
        const responses = view.responses.filter((r) => r.stage === 'solve' && r.step === i)
        const latest = [...responses].reverse().find((r) => r.kind === 'submit')
        const struggling = responses.filter((r) => r.kind === 'submit' && r.verdict === 'incorrect').length >= 2
        return (
          <article key={i} className="flex flex-col gap-3 rounded-lg border p-3">
            <header className="flex items-start gap-2">
              <VerdictIcon verdict={latest?.verdict ?? null} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  Step {i + 1}: <InlineText text={s.outline} />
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
            <WorkPanel view={view} stage="solve" step={i} onResponse={onResponse} placeholder="Your work for this step" compact />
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
      <NextButton onClick={onNext}>Next: check the answer</NextButton>
    </div>
  )
}

function CheckStage({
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
  const [error, setError] = useState<string | null>(null)
  const exact = view.question.answerKind !== 'none'
  const checked = view.responses.some((r) => r.stage === 'check' && r.kind === 'submit')

  async function finish() {
    setError(null)
    try {
      onFinished(await api<AttemptView>(`/attempts/${view.attempt.id}/finish`, json('POST', { confidence })))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <p className="text-xs font-medium text-muted-foreground">Your goal from stage 1</p>
        <p className="whitespace-pre-wrap">{view.attempt.goalNote}</p>
      </div>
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
        <div className="flex flex-col gap-2 rounded-lg border p-3">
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

/** Typed work and/or a photo of handwriting for one stage or step, with the feedback on it. */
function WorkPanel({
  view,
  stage,
  step,
  onResponse,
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
  placeholder?: string
  label?: string
  compact?: boolean
  mono?: boolean
  noPhoto?: boolean
}) {
  const api = useApi()
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const responses = view.responses.filter((r) => r.stage === stage && r.step === step)

  async function submit() {
    setBusy(true)
    setError(null)
    const form = new FormData()
    form.append('stage', stage)
    if (step !== null) form.append('step', String(step))
    form.append('text', text)
    if (photo) form.append('photo', photo)
    try {
      const { response } = await api<{ response: StageResponse }>(`/attempts/${view.attempt.id}/work`, {
        method: 'POST',
        body: form,
      })
      onResponse(response)
      setPhoto(null)
      if (fileInput.current) fileInput.current.value = ''
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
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
    </div>
  )
}

function HintButton({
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!view.tutorAvailable) return null
  const used = view.responses.filter((r) => r.kind === 'hint' && r.stage === stage && r.step === step).length
  if (used >= 3) return <span className="text-xs text-muted-foreground">No hints left here</span>

  async function ask() {
    setBusy(true)
    setError(null)
    try {
      const { response } = await api<{ response: StageResponse }>(
        `/attempts/${view.attempt.id}/hint`,
        json('POST', { stage, step }),
      )
      onResponse(response)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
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

const VERDICT_LABEL: Record<Verdict, string> = {
  correct: 'Correct',
  partly: 'Partly there',
  incorrect: 'Not yet',
  unchecked: 'Not checked',
}
const VERDICT_STYLE: Record<Verdict, string> = {
  correct: 'border-emerald-600/50 bg-emerald-50 dark:bg-emerald-950/30',
  partly: 'border-amber-500/50 bg-amber-50 dark:bg-amber-950/30',
  incorrect: 'border-red-500/50 bg-red-50 dark:bg-red-950/30',
  unchecked: 'border-border bg-muted/40',
}

/** Feedback and hints, oldest first, so the student sees their progress. */
function Feedback({ responses, latestOnly }: { responses: StageResponse[]; latestOnly?: boolean }) {
  const shown = latestOnly ? responses.slice(-1) : responses
  if (!shown.length) return null
  return (
    <ul className="flex flex-col gap-2">
      {shown.map((r) =>
        r.kind === 'hint' ? (
          <li key={r.id} className="flex gap-2 rounded-md border border-sky-500/40 bg-sky-50 p-2 text-sm dark:bg-sky-950/30">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-sky-700 dark:text-sky-400" />
            <RichText text={r.feedback} />
          </li>
        ) : r.kind === 'reveal' ? (
          <li key={r.id} className="text-xs text-muted-foreground">
            You chose to see the outline.
          </li>
        ) : (
          <li key={r.id} className={`flex flex-col gap-1 rounded-md border p-2 text-sm ${VERDICT_STYLE[r.verdict]}`}>
            <p className="text-xs font-medium">{VERDICT_LABEL[r.verdict]}</p>
            {r.feedback && <RichText text={r.feedback} />}
            {(r.text || r.photoUrl) && r.stage !== 'unpack' && r.stage !== 'outline' && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">What you sent</summary>
                {r.text && <pre className="mt-1 whitespace-pre-wrap font-sans">{r.text}</pre>}
                {r.photoUrl && (
                  <a href={r.photoUrl} target="_blank" rel="noreferrer" className="underline">
                    Open the photo
                  </a>
                )}
              </details>
            )}
          </li>
        ),
      )}
    </ul>
  )
}

function VerdictIcon({ verdict }: { verdict: Verdict | null }) {
  if (verdict === 'correct') return <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="Correct" />
  if (verdict === 'partly') return <CircleDashed className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label="Partly there" />
  if (verdict === 'incorrect') return <X className="mt-0.5 size-4 shrink-0 text-red-600" aria-label="Not yet" />
  return <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="Not checked yet" />
}

function NextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <div>
      <Button variant="outline" onClick={onClick}>
        {children}
      </Button>
    </div>
  )
}

/** The end of a question: what went well, what to look at again, and where to go next. */
function Summary({
  view,
  onOpen,
  onExit,
  backLabel,
}: {
  view: AttemptView
  onOpen: (id: string) => void
  onExit: () => void
  backLabel: string
}) {
  const api = useApi()
  const { attempt, responses, outline } = view
  const hints = responses.filter((r) => r.kind === 'hint').length
  const stepVerdict = (i: number) =>
    [...responses].reverse().find((r) => r.stage === 'solve' && r.step === i && r.kind === 'submit')?.verdict ?? null
  const finalCheck = [...responses].reverse().find((r) => r.stage === 'check' && r.kind === 'submit')
  const firstOutline = responses.find((r) => r.stage === 'outline')

  async function again() {
    const res = await api<AttemptView>(`/questions/${view.question.id}/attempts`, json('POST', { fresh: true }))
    onOpen(res.attempt.id)
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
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
      {view.skillResults && view.skillResults.length > 0 && <SkillResults results={view.skillResults} />}
      <div className="flex flex-wrap gap-2">
        {attempt.parentAttemptId ? (
          <Button onClick={() => onOpen(attempt.parentAttemptId!)}>Back to the original question</Button>
        ) : (
          <Button onClick={onExit}>{backLabel}</Button>
        )}
        <Button variant="outline" onClick={again}>
          Practice this question again
        </Button>
      </div>
    </div>
  )
}

/**
 * How each skill moved with this question, specifically: which ones are
 * now mastered, and when each comes back for review.
 */
function SkillResults({ results }: { results: SkillResult[] }) {
  const pct = (n: number) => `${Math.round(n * 100)}%`
  return (
    <div className="flex flex-col gap-1 border-t pt-3 text-sm">
      <p className="font-medium">Skills</p>
      <ul className="flex flex-col gap-1">
        {results.map((r) => (
          <li key={r.skillId}>
            {r.name}: {r.before === null ? `first practice, now ${pct(r.after)}` : `${pct(r.before)} → ${pct(r.after)}`}
            {r.mastered ? (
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
