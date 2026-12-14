import { useAuth } from '@clerk/react'
import { useCallback } from 'react'

const baseUrl = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '')

export type DocumentKind = 'exam' | 'practice_exam' | 'syllabus' | 'rubric' | 'other'

export type Season = 'winter' | 'spring' | 'summer' | 'fall'

export type ExtractionStatus = 'idle' | 'running' | 'done' | 'failed'

export type StudyDocument = {
  id: string
  courseId: string | null
  extractionStatus: ExtractionStatus
  extractionError: string | null
  kind: DocumentKind
  title: string
  /** With year, the offering the exam came from, such as Fall 2024. */
  season: Season | null
  year: number | null
  contentType: string
  sizeBytes: number
  createdAt: string
}

export type Course = { id: string; name: string; createdAt: string }
export type Starter = { id: string; label: string; skillCount: number }

export type Skill = {
  id: string
  name: string
  description: string
  /** 1 is the base of the pyramid. */
  layer: number
  source: 'starter' | 'ai' | 'student'
  /** IDs of skills this one builds on. */
  requires: string[]
}

export type Step = {
  id?: string
  isDecoy: boolean
  outline: string
  work: string
  skillIds: string[]
}

export type Question = {
  id: string
  documentId: string
  position: number
  label: string
  prompt: string
  points: number | null
  topic: string | null
  status: 'draft' | 'reviewed'
  /** exam: split from an upload. practice: a smaller problem the AI wrote. */
  origin: 'exam' | 'practice'
  sourceQuestionId: string | null
  answerKind: AnswerKind
  answerKey: string
  updatedAt: string
  steps: Step[]
}

/** Answers code can check exactly. */
export type AnswerKind = 'none' | 'dfa' | 'nfa' | 'regex'

export type Stage = 'unpack' | 'outline' | 'setup' | 'solve' | 'check' | 'done'
export type Verdict = 'correct' | 'partly' | 'incorrect' | 'unchecked'

/** One thing the student did at a stage, and the feedback on it. */
export type StageResponse = {
  id: string
  stage: Stage
  /** Which solution step (from 0), for the solve stage. */
  step: number | null
  kind: 'submit' | 'hint' | 'reveal'
  text: string
  /** A link to the photo of handwritten work, valid for 5 minutes. */
  photoUrl: string | null
  verdict: Verdict
  feedback: string
  createdAt: string
}

/** Everything the practice screen needs for one attempt. Never includes the solution's work. */
export type AttemptView = {
  attempt: {
    id: string
    stage: Stage
    depth: number
    parentAttemptId: string | null
    parentStep: number | null
    focusSkill: string | null
    goalNote: string
    givensNote: string
    outlineDone: boolean
    outlineRevealed: boolean
    /** Some lines in the outline bank don't belong (never which ones). Off the first time through a question. */
    withDecoys: boolean
    confidence: number | null
    createdAt: string
    finishedAt: string | null
  }
  question: {
    id: string
    label: string
    prompt: string
    points: number | null
    topic: string | null
    origin: 'exam' | 'practice'
    status: 'draft' | 'reviewed'
    answerKind: AnswerKind
    stepCount: number
  }
  outlineBank: { id: string; outline: string }[]
  outline: { outline: string; skills: { id: string; name: string }[] }[] | null
  responses: StageResponse[]
  children: { id: string; label: string; stage: Stage; parentStep: number | null; finishedAt: string | null }[]
  tutorAvailable: boolean
}

/** Sends a JSON body. */
export const json = (method: string, data?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: data === undefined ? undefined : JSON.stringify(data),
})

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * Returns a fetch for the API that attaches the signed-in user's Clerk token.
 * The token goes in a header, never a cookie, so other sites can't borrow it.
 */
export function useApi() {
  const { getToken } = useAuth()

  return useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      const token = await getToken()
      if (!token) throw new ApiError('Your session has no sign-in token yet. Try signing out and back in.', 401)
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message =
          res.status === 401
            ? 'The server did not accept your sign-in. Check the API terminal for the reason.'
            : (body.error ?? `Request failed (${res.status})`)
        throw new ApiError(message, res.status)
      }
      return body as T
    },
    [getToken],
  )
}
