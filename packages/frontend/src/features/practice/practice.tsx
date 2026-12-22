import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ArrowLeft } from 'lucide-react'
import { RichText } from '@/components/rich-text'
import { Button } from '@/components/ui/button'
import { UnitTags } from '@/components/unit-tags'
import { json, useApi, type AttemptView, type FocusLesson, type Stage, type StageResponse } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { CheckStage } from './check-stage'
import { FocusLessonScreen } from './focus-lesson'
import { NextButton } from './next-button'
import { OutlineStage } from './outline-stage'
import { PinnedNotes } from './pinned-notes'
import { SolveStage } from './solve-stage'
import { STAGES } from './stages'
import { Summary, type SessionRun } from './summary'
import { UnitStage } from './unit-stage'
import { UnpackStage } from './unpack-stage'
import { WorkPanel } from './work-panel'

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
  session,
}: {
  attemptId: string
  backLabel?: string
  /** Set while working through a study session. */
  session?: SessionRun
  /** Opens another attempt: a smaller problem, or back to the parent. */
  onOpen: (attemptId: string) => void
  onExit: () => void
}) {
  const api = useApi()
  const [view, setView] = useState<AttemptView | null>(null)
  const { error, setError, run } = useAction()
  // A Focus Mode lesson, over the top of the question until the student goes back.
  const [lesson, setLesson] = useState<{ response: StageResponse; opened: FocusLesson } | null>(null)
  const scrollBack = useRef(0)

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

  function openLesson(response: StageResponse, opened: FocusLesson) {
    scrollBack.current = window.scrollY
    setLesson({ response, opened })
  }
  function closeLesson() {
    // The question has to be back on the page before it can scroll to the same spot.
    flushSync(() => setLesson(null))
    window.scrollTo({ top: scrollBack.current })
    load() // For how far the lesson got.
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

  const questionScreen = (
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

      <article className="flex flex-col gap-2 rounded-xl border bg-card p-4">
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
            <Summary view={view} onOpen={onOpen} onExit={onExit} backLabel={backLabel} session={session} />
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
                  <WorkPanel view={view} stage="setup" step={null} onResponse={addResponse} onLesson={openLesson} placeholder="Write out the givens, assumptions and definitions you'll use." />
                  <NextButton onClick={() => goTo('solve')}>Next: solve</NextButton>
                </>
              )}
              {attempt.stage === 'solve' && (
                <SolveStage view={view} onResponse={addResponse} onLesson={openLesson} onOpen={onOpen} onNext={() => goTo('check')} />
              )}
              {attempt.stage === 'check' && <CheckStage view={view} onResponse={addResponse} onFinished={setView} />}
            </>
          )}
        </div>
        <PinnedNotes view={view} />
      </div>
    </section>
  )

  return (
    <>
      {lesson && <FocusLessonScreen view={view} response={lesson.response} opened={lesson.opened} onClose={closeLesson} />}
      {/* Hidden rather than removed, so nothing typed is lost during a lesson. */}
      <div className={lesson ? 'hidden' : ''}>{questionScreen}</div>
    </>
  )
}
