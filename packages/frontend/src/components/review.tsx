import { useCallback, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { inputClass, textareaClass } from '@/components/form'
import { InlineText, RichText } from '@/components/rich-text'
import { ANSWER_FORMATS } from '@/lib/answers'
import { json, useApi, type Question, type Skill, type Step, type StudyDocument } from '@/lib/api'

/** Review the questions the AI pulled out of one document, fixing anything it got wrong. */
export function Review({
  documentId,
  skills,
  onBack,
  onSkillsChanged,
}: {
  documentId: string
  skills: Skill[]
  onBack: () => void
  onSkillsChanged: () => void
}) {
  const api = useApi()
  const [doc, setDoc] = useState<StudyDocument | null>(null)
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await api<{ document: StudyDocument; questions: Question[] }>(`/documents/${documentId}/questions`)
      setDoc(res.document)
      setQuestions(res.questions)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, documentId])

  useEffect(() => {
    load()
  }, [load])

  const reviewed = questions?.filter((q) => q.status === 'reviewed').length ?? 0

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">{doc?.title ?? 'Questions'}</h2>
          {questions && (
            <p className="text-sm text-muted-foreground">
              {reviewed} of {questions.length} reviewed. Check each question, its steps and its skills, then mark it
              reviewed.
            </p>
          )}
        </div>
        <Button variant="outline" onClick={onBack}>
          Back to files
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {questions === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : questions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No questions yet. If this document is still being split, check back in a minute.</p>
      ) : (
        questions.map((q) => (
          <QuestionCard
            key={q.id}
            question={q}
            skills={skills}
            courseId={doc?.courseId ?? null}
            onSaved={(saved) => setQuestions((qs) => qs?.map((x) => (x.id === saved.id ? saved : x)) ?? null)}
            onDeleted={() => setQuestions((qs) => qs?.filter((x) => x.id !== q.id) ?? null)}
            onSkillsChanged={onSkillsChanged}
          />
        ))
      )}
    </section>
  )
}

function QuestionCard({
  question,
  skills,
  courseId,
  onSaved,
  onDeleted,
  onSkillsChanged,
}: {
  question: Question
  skills: Skill[]
  courseId: string | null
  onSaved: (q: Question) => void
  onDeleted: () => void
  onSkillsChanged: () => void
}) {
  const api = useApi()
  const [editing, setEditing] = useState(false)
  // The solution, answer key and decoys stay hidden until asked for, so
  // reviewing a question doesn't spoil practicing it later.
  const [showAnswer, setShowAnswer] = useState(false)
  const [draft, setDraft] = useState(question)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(q: Question, status: Question['status']) {
    setBusy(true)
    setError(null)
    try {
      const { question: saved } = await api<{ question: Question }>(
        `/questions/${q.id}`,
        json('PUT', {
          label: q.label,
          prompt: q.prompt,
          points: q.points,
          topic: q.topic,
          status,
          answerKind: q.answerKind,
          answerKey: q.answerKey,
          steps: q.steps.map(({ outline, work, isDecoy, skillIds }) => ({ outline, work, isDecoy, skillIds })),
        }),
      )
      onSaved(saved)
      setDraft(saved)
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm(`Delete question ${question.label}?`)) return
    try {
      await api(`/questions/${question.id}`, { method: 'DELETE' })
      onDeleted()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const skillName = (id: string) => skills.find((s) => s.id === id)?.name ?? 'Unknown skill'

  return (
    <article
      className={`flex flex-col gap-3 rounded-lg border p-4 ${question.status === 'reviewed' ? 'border-foreground/30' : ''}`}
    >
      <header className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-heading font-semibold">
            Question {question.label}
            {question.points !== null && (
              <span className="font-normal text-muted-foreground"> · {question.points} points</span>
            )}
          </h3>
          <p className="text-xs text-muted-foreground">
            {question.topic ?? 'No topic'} ·{' '}
            {question.origin === 'practice'
              ? 'Practice problem the AI wrote'
              : question.status === 'reviewed'
                ? 'Reviewed'
                : 'Draft from the AI'}
            {question.answerKind !== 'none' && ` · ${ANSWER_KINDS[question.answerKind]} answer checked exactly`}
          </p>
        </div>
        {!editing && (
          <div className="flex shrink-0 gap-2">
            {question.status === 'draft' && (
              <Button size="sm" disabled={busy} onClick={() => save(question, 'reviewed')}>
                Looks right
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => (setDraft(question), setEditing(true))}>
              Edit
            </Button>
          </div>
        )}
      </header>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {editing ? (
        <QuestionEditor
          draft={draft}
          setDraft={setDraft}
          skills={skills}
          courseId={courseId}
          onSkillsChanged={onSkillsChanged}
        />
      ) : (
        <>
          <RichText text={question.prompt} />
          <div>
            <Button variant="outline" size="sm" aria-expanded={showAnswer} onClick={() => setShowAnswer(!showAnswer)}>
              {showAnswer ? 'Hide answer' : 'Show answer'}
            </Button>
            {!showAnswer && (
              <p className="mt-1 text-xs text-muted-foreground">
                The solution steps and decoy lines are hidden, so you can practice this question later without spoilers.
              </p>
            )}
          </div>
          {showAnswer && (
            <>
              <ol className="flex flex-col gap-2">
                {question.steps
                  .filter((s) => !s.isDecoy)
                  .map((s, i) => (
                    <li key={s.id ?? i} className="rounded-md bg-muted/50 p-2">
                      <details>
                        <summary className="cursor-pointer text-sm font-medium">
                          {i + 1}. <InlineText text={s.outline} />
                        </summary>
                        <RichText text={s.work || '_No work written for this step._'} className="mt-2" />
                      </details>
                      <SkillChips ids={s.skillIds} name={skillName} />
                    </li>
                  ))}
              </ol>
              {question.answerKind !== 'none' && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Exact answer key ({ANSWER_KINDS[question.answerKind]})</summary>
                  <pre className="mt-1 overflow-x-auto rounded-md bg-muted/50 p-2 text-xs">{question.answerKey}</pre>
                </details>
              )}
              {question.steps.some((s) => s.isDecoy) && (
                <div className="text-sm">
                  <p className="font-medium">Decoy lines</p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {question.steps
                      .filter((s) => s.isDecoy)
                      .map((s, i) => (
                        <li key={s.id ?? i}>
                          <InlineText text={s.outline} />
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </>
      )}

      {editing && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => save(draft, 'reviewed')}>
            {busy ? 'Saving…' : 'Save as reviewed'}
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => save(draft, 'draft')}>
            Save as draft
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
          <Button variant="destructive" className="ml-auto" disabled={busy} onClick={remove}>
            Delete question
          </Button>
        </div>
      )}
    </article>
  )
}

function SkillChips({ ids, name }: { ids: string[]; name: (id: string) => string }) {
  if (!ids.length) return null
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {ids.map((id) => (
        <span key={id} className="rounded-full border bg-background px-2 py-0.5 text-xs">
          {name(id)}
        </span>
      ))}
    </div>
  )
}

function QuestionEditor({
  draft,
  setDraft,
  skills,
  courseId,
  onSkillsChanged,
}: {
  draft: Question
  setDraft: (q: Question) => void
  skills: Skill[]
  courseId: string | null
  onSkillsChanged: () => void
}) {
  const api = useApi()
  const [newSkillError, setNewSkillError] = useState<string | null>(null)

  const setStep = (i: number, patch: Partial<Step>) =>
    setDraft({ ...draft, steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  const move = (i: number, by: number) => {
    const steps = [...draft.steps]
    const [step] = steps.splice(i, 1)
    steps.splice(i + by, 0, step!)
    setDraft({ ...draft, steps })
  }
  const removeStep = (i: number) => setDraft({ ...draft, steps: draft.steps.filter((_, j) => j !== i) })
  const addStep = (isDecoy: boolean) =>
    setDraft({ ...draft, steps: [...draft.steps, { outline: '', work: '', isDecoy, skillIds: [] }] })

  async function addSkillTo(i: number, value: string) {
    if (value !== '__new') {
      if (value) setStep(i, { skillIds: [...new Set([...draft.steps[i]!.skillIds, value])] })
      return
    }
    const name = window.prompt('Name of the new skill')?.trim()
    if (!name || !courseId) return
    setNewSkillError(null)
    try {
      const { skill } = await api<{ skill: Skill }>(`/courses/${courseId}/skills`, json('POST', { name }))
      onSkillsChanged()
      setStep(i, { skillIds: [...draft.steps[i]!.skillIds, skill.id] })
    } catch (err) {
      setNewSkillError((err as Error).message)
    }
  }

  const byLayer = [...skills].sort((a, b) => a.layer - b.layer || a.name.localeCompare(b.name))

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[6rem_6rem_1fr]">
        <label className="flex flex-col gap-1 text-sm">
          Number
          <input
            className={inputClass}
            value={draft.label}
            maxLength={40}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Points
          <input
            className={inputClass}
            inputMode="decimal"
            value={draft.points ?? ''}
            onChange={(e) => {
              const n = Number(e.target.value)
              setDraft({ ...draft, points: e.target.value === '' || Number.isNaN(n) ? null : n })
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Topic
          <input
            className={inputClass}
            value={draft.topic ?? ''}
            maxLength={120}
            onChange={(e) => setDraft({ ...draft, topic: e.target.value })}
          />
        </label>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        Question (Markdown, math between $ signs)
        <textarea
          className={textareaClass}
          rows={5}
          value={draft.prompt}
          onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
        />
      </label>
      <div className="rounded-md bg-muted/50 p-2">
        <p className="mb-1 text-xs text-muted-foreground">Preview</p>
        <RichText text={draft.prompt} />
      </div>

      <AnswerKeyEditor draft={draft} setDraft={setDraft} />

      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium">Steps, in order, and decoy lines</p>
        {newSkillError && <p className="text-sm text-destructive">{newSkillError}</p>}
        {draft.steps.map((s, i) => (
          <div key={i} className={`flex flex-col gap-2 rounded-md border p-3 ${s.isDecoy ? 'border-dashed' : ''}`}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">{s.isDecoy ? 'Decoy' : `Step`}</span>
              <input
                className={inputClass}
                placeholder="Outline line"
                maxLength={500}
                value={s.outline}
                onChange={(e) => setStep(i, { outline: e.target.value })}
              />
              <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Move down"
                disabled={i === draft.steps.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => removeStep(i)}>
                <X />
              </Button>
            </div>
            {!s.isDecoy && (
              <>
                <textarea
                  className={textareaClass}
                  rows={3}
                  placeholder="The work for this step"
                  value={s.work}
                  onChange={(e) => setStep(i, { work: e.target.value })}
                />
                <div className="flex flex-wrap items-center gap-1">
                  {s.skillIds.map((id) => (
                    <button
                      key={id}
                      className="rounded-full border px-2 py-0.5 text-xs hover:bg-muted"
                      title="Remove this skill"
                      onClick={() => setStep(i, { skillIds: s.skillIds.filter((x) => x !== id) })}
                    >
                      {skills.find((k) => k.id === id)?.name ?? 'Unknown skill'} ×
                    </button>
                  ))}
                  <select
                    className="h-6 rounded-md border border-input bg-background px-1 text-xs"
                    value=""
                    onChange={(e) => addSkillTo(i, e.target.value)}
                    disabled={!courseId}
                  >
                    <option value="">+ Add skill</option>
                    {byLayer
                      .filter((k) => !s.skillIds.includes(k.id))
                      .map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.layer}. {k.name}
                        </option>
                      ))}
                    <option value="__new">New skill…</option>
                  </select>
                </div>
              </>
            )}
          </div>
        ))}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => addStep(false)}>
            Add step
          </Button>
          <Button variant="outline" size="sm" onClick={() => addStep(true)}>
            Add decoy
          </Button>
        </div>
      </div>
    </div>
  )
}

const ANSWER_KINDS = { none: 'None', dfa: 'DFA', nfa: 'NFA', regex: 'Regex' } as const

/** The answer key that code checks exactly, for questions whose answer is a DFA, NFA or regex. */
function AnswerKeyEditor({ draft, setDraft }: { draft: Question; setDraft: (q: Question) => void }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <label className="flex flex-col gap-1 text-sm">
        Exact answer check
        <select
          className={inputClass}
          value={draft.answerKind}
          onChange={(e) => setDraft({ ...draft, answerKind: e.target.value as Question['answerKind'] })}
        >
          <option value="none">None: the AI checks the answer</option>
          <option value="dfa">DFA: checked exactly by code</option>
          <option value="nfa">NFA: checked exactly by code</option>
          <option value="regex">Regex: checked exactly by code</option>
        </select>
      </label>
      {draft.answerKind !== 'none' && (
        <>
          <textarea
            className={`${textareaClass} font-mono`}
            rows={6}
            value={draft.answerKey}
            placeholder={draft.answerKind === 'regex' ? ANSWER_FORMATS.regex : ANSWER_FORMATS.automaton}
            onChange={(e) => setDraft({ ...draft, answerKey: e.target.value })}
          />
          <p className="text-xs text-muted-foreground">
            {draft.answerKind === 'regex'
              ? 'First line: the alphabet. Second line: the regex, with ∪ or | for union, * + ? after a part, ε, Ø, and Σ for any symbol.'
              : 'One fact per line: alphabet, start state, accepting states, then one move per line like "q0 a -> q1".'}
          </p>
        </>
      )}
    </div>
  )
}
