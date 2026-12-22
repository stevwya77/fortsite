import { Check, CircleDashed, Lightbulb, X } from 'lucide-react'
import { RichText } from '@/components/rich-text'
import type { StageResponse, Verdict } from '@/lib/api'
import { VERDICT_LABEL, VERDICT_STYLE } from './responses'

/** Feedback and hints, oldest first, so the student sees their progress. */
export function Feedback({ responses, latestOnly }: { responses: StageResponse[]; latestOnly?: boolean }) {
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

export function VerdictIcon({ verdict, small }: { verdict: Verdict | null; small?: boolean }) {
  const size = small ? 'size-3' : 'mt-0.5 size-4'
  if (verdict === 'correct') return <Check className={`${size} shrink-0 text-emerald-600`} aria-label="Correct" />
  if (verdict === 'partly') return <CircleDashed className={`${size} shrink-0 text-amber-600`} aria-label="Partly there" />
  if (verdict === 'incorrect') return <X className={`${size} shrink-0 text-red-600`} aria-label="Not yet" />
  return <CircleDashed className={`${size} shrink-0 text-muted-foreground`} aria-label="Not checked yet" />
}
