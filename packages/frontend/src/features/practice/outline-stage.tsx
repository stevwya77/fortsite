import { useState } from 'react'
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
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from 'lucide-react'
import { InlineText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { Feedback } from './feedback'
import { HintButton } from './hint-button'
import { NextButton } from './next-button'

type Mark = 'right' | 'wrong' | 'extra'

/**
 * Stage 2: tap lines in the bank to add them, then drag (or use the arrows)
 * to put them in order. Decoy lines look just like real ones. The first time
 * through a question there are none; they're mixed in once the student has
 * seen the right order.
 */
export function OutlineStage({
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
