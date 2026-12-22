import { useState, type ReactNode } from 'react'
import { ChevronDown, Pin } from 'lucide-react'
import { InlineText } from '@/components/rich-text'
import type { AttemptView, StageResponse, Verdict } from '@/lib/api'
import { VerdictIcon } from './feedback'
import { latestWork } from './responses'

/**
 * Everything the student has settled so far, kept in the margin for the whole
 * question: the goal and givens, the outline, the set-up and each
 * step's work. Open beside the work on wide screens; a tap away on phones.
 */
export function PinnedNotes({ view }: { view: AttemptView }) {
  const { attempt, outline, responses } = view
  const [open, setOpen] = useState(() => window.matchMedia('(min-width: 768px)').matches)
  const setup = latestWork(responses, 'setup', null)
  const steps = (outline ?? []).map((_, i) => latestWork(responses, 'solve', i))
  const symbols = view.symbols.filter((s) => s.definition)
  if (!attempt.goalNote && !attempt.givensNote && !symbols.length) return null
  return (
    <aside className="order-first flex flex-col gap-3 self-start rounded-lg border bg-muted/30 p-3 text-sm md:sticky md:top-4 md:order-none md:max-h-[calc(100svh-2rem)] md:overflow-y-auto">
      <button
        className="flex items-center gap-1 text-left text-xs font-medium text-muted-foreground md:pointer-events-none"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <Pin className="size-3" /> Your notes
        <ChevronDown className={`ml-auto size-3 md:hidden ${open ? 'rotate-180' : ''}`} />
      </button>
      <div className={`flex-col gap-3 ${open ? 'flex' : 'hidden md:flex'}`}>
        {attempt.goalNote && (
          <Note title="Goal">
            <p className="whitespace-pre-wrap">{attempt.goalNote}</p>
          </Note>
        )}
        {attempt.givensNote && (
          <Note title="Givens">
            <p className="whitespace-pre-wrap">{attempt.givensNote}</p>
          </Note>
        )}
        {symbols.length > 0 && (
          <Note title="Symbols">
            <ul className="flex flex-col gap-1">
              {symbols.map((s) => (
                <li key={s.key} className="flex gap-2">
                  <span className="w-5 shrink-0 text-center">{s.glyph}</span>
                  <span className="whitespace-pre-wrap">{s.definition}</span>
                </li>
              ))}
            </ul>
          </Note>
        )}
        {outline && (
          <Note title="Outline">
            <ol className="list-decimal pl-4">
              {outline.map((s, i) => (
                <li key={i}>
                  <InlineText text={s.outline} />
                </li>
              ))}
            </ol>
          </Note>
        )}
        {setup && (
          <Note title="Set up">
            <SentWork response={setup} />
          </Note>
        )}
        {steps.map(
          (work, i) =>
            work && (
              <Note key={i} title={`Step ${i + 1}`} verdict={work.verdict}>
                <SentWork response={work} />
              </Note>
            ),
        )}
      </div>
    </aside>
  )
}

function Note({ title, verdict, children }: { title: string; verdict?: Verdict; children: ReactNode }) {
  return (
    <div className="min-w-0 break-words">
      <p className="flex items-center gap-1 text-xs font-medium">
        {title}
        {verdict && <VerdictIcon verdict={verdict} small />}
      </p>
      {children}
    </div>
  )
}

function SentWork({ response }: { response: StageResponse }) {
  return (
    <>
      {response.text && <p className="whitespace-pre-wrap">{response.text}</p>}
      {response.photoUrl && (
        <a href={response.photoUrl} target="_blank" rel="noreferrer" className="text-xs underline">
          Your photo
        </a>
      )}
    </>
  )
}
