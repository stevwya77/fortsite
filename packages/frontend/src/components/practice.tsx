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
import { ArrowDown, ArrowLeft, ArrowUp, Camera, Check, ChevronDown, CircleDashed, GripVertical, Lightbulb, Pin, Plus, X } from 'lucide-react'
import { ReflectionNotes, RepairedCracks } from '@/components/engagement'
import { Button } from '@/components/ui/button'
import { textareaClass } from '@/components/form'
import { UnitTags } from '@/components/unit-tags'
import { InlineText, RichText } from '@/components/rich-text'
import { ANSWER_FORMATS } from '@/lib/answers'
import { useAction } from '@/lib/use-action'
import { pct, whenDue } from '@/lib/utils'
import { json, useApi, type AttemptView, type SkillResult, type Stage, type StageResponse, type SymbolItem, type Verdict } from '@/lib/api'

const STAGES: { id: Exclude<Stage, 'done'>; label: string; blurb: string }[] = [
  { id: 'unit', label: 'Unit', blurb: 'Before you start: which units does this question use? Check every one, including earlier units it builds on.' },
  { id: 'unpack', label: 'Unpack', blurb: 'In your own words: what is the question asking for, and what does it give you?' },
  { id: 'outline', label: 'Outline', blurb: 'Build the plan before doing any math.' },
  { id: 'setup', label: 'Set up', blurb: 'Plug the givens into the plan: values into formulas, or for a proof, the assumptions and definitions written out.' },
  { id: 'solve', label: 'Solve', blurb: 'Work each step. Check them one at a time, typed or as a photo of your handwriting.' },
  { id: 'check', label: 'Check', blurb: 'Compare your answer with the goal in your notes. Does it answer exactly what was asked?' },
]

const CONFIDENCE = ['Guessing', 'Unsure', 'Fairly sure', 'Certain']

/**
 * Works one question in five stages, one stage on screen at a time with just
 * the question and a back button around it. What the student has settled so
 * far (goal, givens, outline, each step's work) stays in the margin notes.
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
  const { error, setError, run } = useAction()

  const load = useCallback(async () => {
    try {
      setView(await api<AttemptView>(`/attempts/${attemptId}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, attemptId, setError])

  useEffect(() => {
    load()
  }, [load])

  if (!view) return <p className="text-sm text-muted-foreground">{error ?? 'Loading…'}</p>

  const { attempt, question } = view
  const finished = attempt.stage === 'done'

  async function goTo(stage: Stage) {
    await run(async () => {
      setView(await api<AttemptView>(`/attempts/${attemptId}/stage`, json('POST', { stage })))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    })
  }

  const addResponse = (r: StageResponse) => setView((v) => v && { ...v, responses: [...v.responses, r] })
  const canEnter = (stage: Stage) =>
    stage === 'unit'
      ? !!view.unit
      : !attempt.unitPending &&
        (stage === 'unpack' || (!!attempt.goalNote && !!attempt.givensNote && (stage === 'outline' || attempt.outlineDone)))
  const openChild = view.children.find((c) => !c.finishedAt)
  const stages = STAGES.filter((s) => s.id !== 'unit' || view.unit)
  const index = stages.findIndex((s) => s.id === attempt.stage)
  const stage = stages[index]
  const previous = index > 0 && canEnter(stages[index - 1]!.id) ? stages[index - 1]! : null
  const context =
    attempt.depth > 0
      ? `Smaller problem${attempt.focusSkill ? ` for ${attempt.focusSkill}` : ''}`
      : attempt.focusSkill
        ? `Drilling ${attempt.focusSkill}`
        : null

  return (
    <section className="flex flex-col gap-5">
      <div>
        {attempt.parentAttemptId ? (
          <Button variant="ghost" size="sm" onClick={() => onOpen(attempt.parentAttemptId!)}>
            <ArrowLeft /> Back to the original question
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={onExit}>
            <ArrowLeft /> {backLabel}
          </Button>
        )}
      </div>

      <article className="flex flex-col gap-2 rounded-lg border p-4">
        <p className="text-xs text-muted-foreground">
          {context && `${context} · `}
          Question {question.label}
          {question.points !== null && ` · ${question.points} points`}
          {question.origin === 'practice' && ' · written by the AI'}
        </p>
        <RichText text={question.prompt} />
        {/* Hidden until the unit step is answered: the units are its answer. */}
        {!attempt.unitPending && <UnitTags units={view.unit?.answer ?? (question.topic ? [question.topic] : [])} />}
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

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-5 md:grid-cols-[1fr_16rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {finished ? (
            <Summary view={view} onOpen={onOpen} onExit={onExit} backLabel={backLabel} />
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-heading text-base font-semibold">
                    {stage?.id === 'unit' ? 'Before you start' : `Stage ${STAGES.indexOf(stage!)} of 5`}: {stage?.label}
                  </h2>
                  {previous && (
                    <Button variant="ghost" size="xs" onClick={() => goTo(previous.id)}>
                      <ArrowLeft /> {previous.label}
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {stage?.blurb}
                  {attempt.stage === 'outline' &&
                    (attempt.withDecoys
                      ? ' Some lines in the bank don’t belong.'
                      : ' Every line in the bank belongs. Next time, some decoys will be mixed in.')}
                </p>
              </div>
              {attempt.stage === 'unit' && view.unit && (
                <UnitStage view={view} unit={view.unit} onChanged={setView} onNext={() => goTo('unpack')} />
              )}
              {attempt.stage === 'unpack' && (
                <UnpackStage view={view} onResponse={addResponse} onSaved={load} onChanged={setView} onNext={() => goTo('outline')} />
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

/** The latest answer sent for one stage or solve step, if any. */
function latestSubmit(responses: StageResponse[], stage: Stage, step: number | null) {
  return [...responses].reverse().find((r) => r.stage === stage && r.step === step && r.kind === 'submit')
}

/** The latest piece of work sent for one stage or solve step, if any. */
function latestWork(responses: StageResponse[], stage: Stage, step: number | null) {
  return [...responses]
    .reverse()
    .find((r) => r.stage === stage && r.step === step && r.kind === 'submit' && (r.text || r.photoUrl))
}

/**
 * Everything the student has settled so far, kept in the margin for the whole
 * question: the goal and givens, the outline, the set-up and each
 * step's work. Open beside the work on wide screens; a tap away on phones.
 */
function PinnedNotes({ view }: { view: AttemptView }) {
  const { attempt, outline, responses } = view
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const setup = latestWork(responses, 'setup', null)
  const steps = (outline ?? []).map((_, i) => latestWork(responses, 'solve', i))
  const symbols = view.symbols.filter((s) => s.definition)
  if (!attempt.goalNote && !attempt.givensNote && !symbols.length) return null
  return (
    <aside className="order-first flex flex-col gap-3 self-start rounded-lg border bg-muted/30 p-3 text-sm md:sticky md:top-4 md:order-none md:max-h-[calc(100svh-2rem)] md:overflow-y-auto">
      <button
        className="flex items-center gap-1 text-left text-xs font-medium text-muted-foreground md:pointer-events-none"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <Pin className="size-3" /> Your notes
        <ChevronDown className={`ml-auto size-3 md:hidden ${open ? 'rotate-180' : ''}`} />
      </button>
      <div className={`flex-col gap-3 ${open ? 'flex' : 'hidden md:flex'}`}>
        {attempt.goalNote && (
          <Note title="Goal">
            <p className="whitespace-pre-wrap">{attempt.goalNote}</p>
          </Note>
        )}
        {attempt.givensNote && (
          <Note title="Givens">
            <p className="whitespace-pre-wrap">{attempt.givensNote}</p>
          </Note>
        )}
        {symbols.length > 0 && (
          <Note title="Symbols">
            <ul className="flex flex-col gap-1">
              {symbols.map((s) => (
                <li key={s.key} className="flex gap-2">
                  <span className="w-5 shrink-0 text-center">{s.glyph}</span>
                  <span className="whitespace-pre-wrap">{s.definition}</span>
                </li>
              ))}
            </ul>
          </Note>
        )}
        {outline && (
          <Note title="Outline">
            <ol className="list-decimal pl-4">
              {outline.map((s, i) => (
                <li key={i}>
                  <InlineText text={s.outline} />
                </li>
              ))}
            </ol>
          </Note>
        )}
        {setup && (
          <Note title="Set up">
            <SentWork response={setup} />
          </Note>
        )}
        {steps.map(
          (work, i) =>
            work && (
              <Note key={i} title={`Step ${i + 1}`} verdict={work.verdict}>
                <SentWork response={work} />
              </Note>
            ),
        )}
      </div>
    </aside>
  )
}

function Note({ title, verdict, children }: { title: string; verdict?: Verdict; children: ReactNode }) {
  return (
    <div className="min-w-0 break-words">
      <p className="flex items-center gap-1 text-xs font-medium">
        {title}
        {verdict && <VerdictIcon verdict={verdict} small />}
      </p>
      {children}
    </div>
  )
}

function SentWork({ response }: { response: StageResponse }) {
  return (
    <>
      {response.text && <p className="whitespace-pre-wrap">{response.text}</p>}
      {response.photoUrl && (
        <a href={response.photoUrl} target="_blank" rel="noreferrer" className="text-xs underline">
          Your photo
        </a>
      )}
    </>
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

function UnpackStage({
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

/**
 * The optional part of unpack: the notation symbols code found in the
 * question, to define in your own words before seeing the meaning. Closed by
 * default; the small grey header lists the symbols still to define, so a
 * glance shows whether it's worth opening. Symbols already known are left out
 * by the API, and with none left the section isn't shown.
 */
function SymbolsSection({ view, onChanged }: { view: AttemptView; onChanged: (v: AttemptView) => void }) {
  const [open, setOpen] = useState(false)
  const { symbols } = view
  if (!symbols.length) return null
  const todo = symbols.filter((s) => s.definition === null)
  return (
    <div className="flex flex-col gap-2">
      <button
        className="flex items-center gap-1 self-start text-left text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <ChevronDown className={`size-3 transition-transform ${open ? '' : '-rotate-90'}`} />
        Define symbols (optional)
        {todo.length > 0 && <span aria-label="Still to define"> · {todo.map((s) => s.glyph).join(' ')}</span>}
      </button>
      {open && (
        <ul className="flex flex-col gap-2">
          {symbols.map((s) => (
            <SymbolCard key={s.key} attemptId={view.attempt.id} symbol={s} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </div>
  )
}

function SymbolCard({
  attemptId,
  symbol,
  onChanged,
}: {
  attemptId: string
  symbol: SymbolItem
  onChanged: (v: AttemptView) => void
}) {
  const api = useApi()
  const [text, setText] = useState(symbol.definition ?? '')
  const [editing, setEditing] = useState(symbol.definition === null)
  const { busy, error, run } = useAction()

  async function send(path: string, body: unknown) {
    await run(async () => {
      const res = await api<{ view: AttemptView }>(`/attempts/${attemptId}/${path}`, json('POST', body))
      onChanged(res.view)
    })
  }

  return (
    <li className="flex gap-3 rounded-md border p-2 text-sm">
      <span className="w-8 shrink-0 text-center text-lg leading-7">{symbol.glyph}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {editing ? (
          <>
            <textarea
              className={textareaClass}
              rows={2}
              maxLength={2000}
              value={text}
              aria-label={`What ${symbol.glyph} means, in your own words`}
              placeholder={`What does ${symbol.glyph} mean? Your own words.`}
              onChange={(e) => setText(e.target.value)}
            />
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !text.trim()}
                onClick={async () => {
                  await send('symbols', { symbol: symbol.key, text })
                  setEditing(false)
                }}
              >
                {busy ? 'Saving…' : 'Compare with the meaning'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="whitespace-pre-wrap">
              <span className="text-xs text-muted-foreground">Yours: </span>
              {symbol.definition}
            </p>
            {symbol.meaning && (
              <p className="rounded bg-muted/50 p-2">
                <span className="text-xs text-muted-foreground">Meaning: </span>
                {symbol.meaning}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Did yours match?</span>
              <Button
                size="xs"
                variant={symbol.matched === true ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => send(`symbols/${symbol.key}/mark`, { matched: true })}
              >
                <Check /> Yes
              </Button>
              <Button
                size="xs"
                variant={symbol.matched === false ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => send(`symbols/${symbol.key}/mark`, { matched: false })}
              >
                Not quite
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
                Rewrite
              </Button>
            </div>
          </>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </li>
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
  const { busy, error, run } = useAction()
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
    await run(async () => {
      const res = await api<{ response: StageResponse; marks: Mark[] | null; correct: boolean }>(
        `/attempts/${view.attempt.id}/outline`,
        json('POST', { stepIds: chosen }),
      )
      onResponse(res.response)
      setMarks(res.marks)
      if (res.correct) onChanged(await api<AttemptView>(`/attempts/${view.attempt.id}`))
    })
  }

  async function reveal() {
    if (!window.confirm('Show the outline? Trying a bit longer helps it stick, but it’s fine to look.')) return
    await run(async () => {
      onChanged(await api<AttemptView>(`/attempts/${view.attempt.id}/outline/reveal`, { method: 'POST' }))
    })
  }

  if (view.attempt.outlineDone) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          {view.attempt.outlineRevealed ? 'Here’s the outline. It’s in your notes.' : 'The outline is in order and saved in your notes.'}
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
        const struggling = responses.filter((r) => r.kind === 'submit' && r.verdict === 'incorrect').length >= 2
        return (
          <article key={i} className={`flex flex-col gap-3 rounded-lg border p-3 ${i === current ? '' : 'hidden'}`}>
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

function VerdictIcon({ verdict, small }: { verdict: Verdict | null; small?: boolean }) {
  const size = small ? 'size-3' : 'mt-0.5 size-4'
  if (verdict === 'correct') return <Check className={`${size} shrink-0 text-emerald-600`} aria-label="Correct" />
  if (verdict === 'partly') return <CircleDashed className={`${size} shrink-0 text-amber-600`} aria-label="Partly there" />
  if (verdict === 'incorrect') return <X className={`${size} shrink-0 text-red-600`} aria-label="Not yet" />
  return <CircleDashed className={`${size} shrink-0 text-muted-foreground`} aria-label="Not checked yet" />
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
  const stepVerdict = (i: number) => latestSubmit(responses, 'solve', i)?.verdict ?? null
  const finalCheck = latestSubmit(responses, 'check', null)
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
