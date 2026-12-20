import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import type { WeightSource } from "@/lib/api"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** A review date in words: "due now", "tomorrow", "in 5 days", or a date. */
export function whenDue(due: string | null) {
  if (!due) return null
  const days = Math.round((new Date(due).getTime() - Date.now()) / 86_400_000)
  if (days <= 0) return 'due now'
  if (days === 1) return 'tomorrow'
  if (days < 14) return `in ${days} days`
  return monthDay(new Date(due))
}

/** "Jan 15", in the student's own time zone. */
export const monthDay = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** A date as YYYY-MM-DD in the student's own time zone. */
export const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Today as YYYY-MM-DD in the student's own time zone. */
export const localToday = () => localDate(new Date())

/** "Jan 15" from YYYY-MM-DD, without time zone shifts. */
export const shortDate = (iso: string) => monthDay(new Date(`${iso}T12:00:00`))

/** A 0-to-1 share as a whole percent, such as "42%". */
export const pct = (n: number) => `${Math.round(n * 100)}%`

/** "1 skill", "3 skills". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Where cram mode's exam weights come from, in words. */
export function weightSourceText(source: WeightSource | null) {
  if (!source) return 'No reviewed exams in the bank yet, so it goes weakest skills first.'
  if (source.kind === 'rubric') return `Ranked by the points in your rubric${source.title ? ` "${source.title}"` : ''}.`
  const what = source.kind === 'exam' ? 'past exam' : 'practice exam'
  return `Ranked by how many points each skill took on ${plural(source.documents, what)}${
    source.kind === 'practice_exam' ? ' (no past real exams yet)' : ''
  }. A rubric would be more exact.`
}


/** Sorts skills foundations first, then by name. */
export const bySkillOrder = (a: { layer: number; name: string }, b: { layer: number; name: string }) =>
  a.layer - b.layer || a.name.localeCompare(b.name)
