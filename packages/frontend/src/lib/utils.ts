import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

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
