import { useCallback } from 'react'
import { useGetToken } from './auth'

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

/** study_along follows the syllabus week by week; cram ranks the bank by what the next exam is worth. */
export type StudyMode = 'study_along' | 'cram'

export type Course = { id: string; name: string; mode: StudyMode; createdAt: string }

export type SyllabusWeek = {
  id?: string
  week: number
  /** YYYY-MM-DD, the week's first class day. */
  startsOn: string | null
  title: string
  topics: string
  skillIds: string[]
}

export type CourseExam = { id: string; name: string; date: string; throughWeek: number | null }

export type WeightSource = { kind: 'rubric' | 'exam' | 'practice_exam'; documents: number; title: string | null }

/** Everything the Plan tab edits. */
export type CoursePlan = {
  mode: StudyMode
  weeks: SyllabusWeek[]
  exams: CourseExam[]
  rubrics: { documentId: string; title: string; read: boolean; weights: { skillId: string; points: number }[] }[]
  /** The exam weights cram mode uses, from the best source there is. */
  weights: { source: WeightSource; shares: { skillId: string; share: number }[] } | null
}

/** The study mode's summary on the Progress page. */
export type PlanSummary = {
  mode: StudyMode
  today: string
  exam: (CourseExam & { daysLeft: number }) | null
  hasSyllabus: boolean
  weekCount: number
  currentWeek: SyllabusWeek | null
  weightSource: WeightSource | null
  /** Skills left out of this mode's sessions: not taught yet, or not on the next exam. */
  heldBack: number
}
export type Starter = { id: string; label: string; skillCount: number }

export type Skill = {
  id: string
  name: string
  description: string
  /** 1 is the foundation. */
  layer: number
  /** The part of the course, such as "Logic". Empty if not sorted into one. */
  unit: string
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

export type Stage = 'unit' | 'unpack' | 'outline' | 'setup' | 'solve' | 'check' | 'done'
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
  /** The Focus Mode lesson for the mistake in this work, if it has one. */
  lesson: { mistake: string; title: string } | null
  createdAt: string
}

/** A Focus Mode lesson, showing only the part the student is on. */
export type FocusLesson = {
  mistake: string
  title: string
  part: 'quick' | 'explain' | 'guided' | 'alone' | 'done'
  /** 1 once the idea is being explained another way, else 0. */
  round: number
  /** Whether the problem done alone was right in the end. Null until finished. */
  passed: boolean | null
  /** For quick and guided. */
  question: { prompt: string; choices: string[] } | null
  /** The one to read first comes first. Empty where it would give the answer away. */
  explanations: string[]
  /** For alone. */
  problem: string | null
  /** An answer to the problem that couldn't be checked, to send again. */
  draft: string
}

/** The feedback on one answer in a lesson. */
export type FocusResult = {
  verdict: Verdict
  feedback: string
  /** Which choice is right, once the student has found it or had their one try. */
  rightChoice: number | null
}

export type SymbolItem = {
  key: string
  glyph: string
  definition: string | null
  meaning: string | null
  matched: boolean | null
}

/** Everything the practice screen needs for one attempt. Never includes the solution's work. */
export type AttemptView = {
  attempt: {
    id: string
    stage: Stage
    /** The unit step still has to be answered before stage 1. */
    unitPending: boolean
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
  /**
   * The unit step: which of the course's units the question uses. The
   * right units arrive only after the student's one try. Null when the attempt
   * has no unit step (a smaller problem, a drill, or no units to pick from).
   */
  unit: {
    choices: string[]
    picked: string[] | null
    answer: string[] | null
    verdict: Verdict | null
    feedback: string | null
  } | null
  /**
   * Notation symbols in the question, for the optional part of unpack. Ones
   * the student already knows are left out. `meaning` arrives only once they've
   * written their own definition in this attempt; `matched` is their own mark.
   */
  symbols: SymbolItem[]
  outlineBank: { id: string; outline: string }[]
  outline: { outline: string; skills: { id: string; name: string }[] }[] | null
  responses: StageResponse[]
  children: { id: string; label: string; stage: Stage; parentStep: number | null; finishedAt: string | null }[]
  /** The Focus Mode lessons opened in this attempt. */
  lessons: { mistake: string; passed: boolean | null; finishedAt: string | null }[]
  tutorAvailable: boolean
  /** Once finished: how mastery of each skill used moved, and when it's next reviewed. */
  skillResults: SkillResult[] | null
  /** Once finished: specific notes on how it went, and the readiness estimate before and after. */
  reflection: Reflection | null
  /** Only when starting a drill: the AI wrote this problem just now. */
  generated?: boolean
}

export type SkillResult = {
  skillId: string
  name: string
  /** Chance known before this attempt, or null if never practiced. */
  before: number | null
  after: number
  phase: Phase
  /** Mastered for the first time (or again) with this attempt. */
  mastered: boolean
  /** A crack repaired: it was being learned (or had slipped) before this attempt. */
  repaired: boolean
  /** It had been mastered before, slipped, and is back. */
  again: boolean
  /** Checked steps that used it, all time. */
  steps: number
  due: string | null
}

export type Reflection = {
  /** Specific sentences about this attempt, compared with the student's own history. May be empty. */
  highlights: string[]
  readiness: { before: number; after: number; exam: string | null; basis: ReadinessBasis } | null
}

/** weights: from a rubric or past exams. equal: every practicable skill counts the same. */
export type ReadinessBasis = 'weights' | 'equal'

export type Readiness = {
  /** Expected share of the exam's points, 0 to 1. */
  score: number
  basis: ReadinessBasis
  skillCount: number
  practiced: number
  units: { unit: string; share: number; score: number }[]
  gains: { skillId: string; name: string; share: number; chance: number }[]
  weekAgo: number | null
}

export type Reminder = {
  due: number
  waitingDays: number
  next: { at: string; count: number } | null
}

/** Learn until mastered; Secure while the memory is young; Maintain once it lasts. */
export type Phase = 'new' | 'learn' | 'secure' | 'maintain'

export type SkillProgress = {
  skillId: string
  /** Chance the student knows the skill, 0 to 1. */
  known: number
  phase: Phase
  evidence: number
  correct: number
  lastPracticedAt: string | null
  due: string | null
  overdue: boolean
  stability: number | null
  reviews: number
  lapses: number
  /** Last time, a step using this skill was wrong while the student felt sure. */
  confidentMiss: boolean
  questionCount: number
  /** The syllabus week that teaches it, if known. */
  week: number | null
  /** False when the mode holds it back: not taught yet, or not on the next exam. */
  inPlan: boolean
  /** Cram mode: its share of the next exam, 0 to 1. */
  examShare: number | null
  /** When it last crossed into mastery. */
  masteredAt: string | null
  /** Crossed into mastery in the last 7 days and still there. */
  repairedThisWeek: boolean
}

export type NextItem = {
  kind: 'continue' | 'review' | 'learn' | 'new'
  questionId: string | null
  skillId: string | null
  label: string | null
  skillIds: string[]
  /** A picked-up question's units, once its unit step is answered. */
  units: string[]
  reason: string
  attemptId: string | null
}

export type HomeState =
  | 'upload'
  | 'split'
  | 'splitting'
  | 'check_questions'
  | 'held_back'
  | 'resume'
  | 'final_review'
  | 'session'
  | 'caught_up'

/** The skill a session drills first, with the student's first tries at it so far. */
export type SessionFocus = { name: string; evidence: number; correct: number }

export type StudySession = {
  /** The length the student picks, and about how long these questions take them. */
  minutes: number
  estimate: number
  items: { kind: 'review' | 'learn' | 'new'; questionId: string | null; skillId: string | null }[]
  reviews: number
  focus: SessionFocus | null
}

/** Everything the Home page shows. */
export type HomeView = {
  state: HomeState
  exam: { name: string; daysLeft: number } | null
  /** One per length on offer. Empty when there's nothing to practice. */
  sessions: StudySession[]
  /** The unfinished question. Never names its topic: that would answer its unit step. */
  resume: { attemptId: string; label: string; document: string; stage: Stage } | null
  toCheck: { documentId: string; title: string; questions: number } | null
  progress: { readiness: number | null; mastered: number; skills: number; due: number }
  nextReviewAt: string | null
}

export type NextUp = {
  items: NextItem[]
  counts: { due: number; weak: number; untried: number; practicable: number }
}

/** Sends a JSON body. */
export const json = (method: string, data?: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: data === undefined ? undefined : JSON.stringify(data),
})

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * Returns a fetch for the API that attaches the signed-in user's token (Clerk's,
 * or the local dev sign-in's).
 * The token goes in a header, never a cookie, so other sites can't borrow it.
 */
export function useApi() {
  const getToken = useGetToken()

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
