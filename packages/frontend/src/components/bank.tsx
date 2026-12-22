import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { inputClass } from '@/components/form'
import { RichText } from '@/components/rich-text'
import { json, useApi, type AttemptView, type Course, type Question, type Skill } from '@/lib/api'
import { bySkillOrder } from '@/lib/utils'

/** Every question in a course, optionally only those that use one skill. */
export function Bank({
  course,
  skills,
  onPractice,
}: {
  course: Course
  skills: Skill[]
  /** Opens the practice screen for an attempt. */
  onPractice: (attemptId: string) => void
}) {
  const api = useApi()
  const [starting, setStarting] = useState<string | null>(null)

  // Picks up an unfinished attempt at this question, or starts one.
  async function practice(questionId: string) {
    setStarting(questionId)
    setError(null)
    try {
      const res = await api<AttemptView>(`/questions/${questionId}/attempts`, json('POST', {}))
      onPractice(res.attempt.id)
    } catch (err) {
      setError((err as Error).message)
      setStarting(null)
    }
  }
  const [skillId, setSkillId] = useState('')
  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    const query = skillId ? `?skillId=${encodeURIComponent(skillId)}` : ''
    api<{ questions: Question[] }>(`/courses/${course.id}/questions${query}`)
      .then((res) => current && setQuestions(res.questions))
      .catch((err) => current && setError((err as Error).message))
    return () => {
      current = false
    }
  }, [api, course.id, skillId])

  const skillName = (id: string) => skills.find((s) => s.id === id)?.name
  const byLayer = [...skills].sort(bySkillOrder)

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">Question bank</h2>
          <p className="text-sm text-muted-foreground">
            {questions ? `${questions.length} questions` : 'Loading…'}
            {questions && ` · ${questions.filter((q) => q.status === 'reviewed').length} reviewed`}
          </p>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Only questions that use
          <select className={inputClass} value={skillId} onChange={(e) => setSkillId(e.target.value)}>
            <option value="">Any skill</option>
            {byLayer.map((s) => (
              <option key={s.id} value={s.id}>
                {s.layer}. {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {questions?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No questions yet. Upload an exam under Files and split it into questions.
        </p>
      )}
      {questions?.map((q) => {
        const tagged = [...new Set(q.steps.flatMap((s) => s.skillIds))]
        return (
          <article key={q.id} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                Question {q.label}
                {q.points !== null && ` · ${q.points} points`}
                {q.topic && ` · ${q.topic}`}
                {q.origin === 'practice' ? ' · practice problem the AI wrote' : q.status === 'draft' && ' · not reviewed yet'}
              </p>
              {q.status === 'reviewed' || q.origin === 'practice' ? (
                <Button size="sm" disabled={starting !== null} onClick={() => practice(q.id)}>
                  {starting === q.id ? 'Opening…' : 'Practice'}
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Review it under Files to practice</span>
              )}
            </div>
            <RichText text={q.prompt} />
            <div className="flex flex-wrap gap-1">
              {tagged.map((id) => (
                <span key={id} className={`rounded-full border px-2 py-0.5 text-xs ${id === skillId ? 'bg-muted' : ''}`}>
                  {skillName(id) ?? 'Unknown skill'}
                </span>
              ))}
            </div>
          </article>
        )
      })}
    </section>
  )
}
