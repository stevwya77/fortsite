import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { textareaClass } from '@/components/form'
import { Button } from '@/components/ui/button'
import { json, useApi, type AttemptView, type SymbolItem } from '@/lib/api'
import { useAction } from '@/lib/use-action'

/**
 * The optional part of unpack: the notation symbols code found in the
 * question, to define in your own words before seeing the meaning. Closed by
 * default; the small grey header lists the symbols still to define, so a
 * glance shows whether it's worth opening. Symbols already known are left out
 * by the API, and with none left the section isn't shown.
 */
export function SymbolsSection({ view, onChanged }: { view: AttemptView; onChanged: (v: AttemptView) => void }) {
  const [open, setOpen] = useState(false)
  const { symbols } = view
  if (!symbols.length) return null
  const todo = symbols.filter((s) => s.definition === null)
  return (
    <div className="flex flex-col gap-2">
      <button
        className="flex items-center gap-1 self-start text-left text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <ChevronDown className={`size-3 transition-transform ${open ? '' : '-rotate-90'}`} />
        Define symbols (optional)
        {todo.length > 0 && <span aria-label="Still to define"> · {todo.map((s) => s.glyph).join(' ')}</span>}
      </button>
      {open && (
        <ul className="flex flex-col gap-2">
          {symbols.map((s) => (
            <SymbolCard key={s.key} attemptId={view.attempt.id} symbol={s} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </div>
  )
}

function SymbolCard({
  attemptId,
  symbol,
  onChanged,
}: {
  attemptId: string
  symbol: SymbolItem
  onChanged: (v: AttemptView) => void
}) {
  const api = useApi()
  const [text, setText] = useState(symbol.definition ?? '')
  const [editing, setEditing] = useState(symbol.definition === null)
  const { busy, error, run } = useAction()

  async function send(path: string, body: unknown) {
    await run(async () => {
      const res = await api<{ view: AttemptView }>(`/attempts/${attemptId}/${path}`, json('POST', body))
      onChanged(res.view)
    })
  }

  return (
    <li className="flex gap-3 rounded-md border p-2 text-sm">
      <span className="w-8 shrink-0 text-center text-lg leading-7">{symbol.glyph}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {editing ? (
          <>
            <textarea
              className={textareaClass}
              rows={2}
              maxLength={2000}
              value={text}
              aria-label={`What ${symbol.glyph} means, in your own words`}
              placeholder={`What does ${symbol.glyph} mean? Your own words.`}
              onChange={(e) => setText(e.target.value)}
            />
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !text.trim()}
                onClick={async () => {
                  await send('symbols', { symbol: symbol.key, text })
                  setEditing(false)
                }}
              >
                {busy ? 'Saving…' : 'Compare with the meaning'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="whitespace-pre-wrap">
              <span className="text-xs text-muted-foreground">Yours: </span>
              {symbol.definition}
            </p>
            {symbol.meaning && (
              <p className="rounded bg-muted/50 p-2">
                <span className="text-xs text-muted-foreground">Meaning: </span>
                {symbol.meaning}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">Did yours match?</span>
              <Button
                size="xs"
                variant={symbol.matched === true ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => send(`symbols/${symbol.key}/mark`, { matched: true })}
              >
                <Check /> Yes
              </Button>
              <Button
                size="xs"
                variant={symbol.matched === false ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => send(`symbols/${symbol.key}/mark`, { matched: false })}
              >
                Not quite
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
                Rewrite
              </Button>
            </div>
          </>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    </li>
  )
}
