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
  return new Date(due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Today as YYYY-MM-DD in the student's own time zone. */
export const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "Jan 15" from YYYY-MM-DD, without time zone shifts. */
export const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Where cram mode's exam weights come from, in words. */
export function weightSourceText(source: WeightSource | null) {
  if (!source) return 'No reviewed exams in the bank yet, so it goes weakest skills first.'
  if (source.kind === 'rubric') return `Ranked by the points in your rubric${source.title ? ` "${source.title}"` : ''}.`
  const what = source.kind === 'exam' ? 'past exam' : 'practice exam'
  return `Ranked by how many points each skill took on ${source.documents} ${what}${source.documents === 1 ? '' : 's'}${
    source.kind === 'practice_exam' ? ' (no past real exams yet)' : ''
  }. A rubric would be more exact.`
}


/** Sorts skills foundations first, then by name. */
export const bySkillOrder = (a: { layer: number; name: string }, b: { layer: number; name: string }) =>
  a.layer - b.layer || a.name.localeCompare(b.name)
