import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { inputClass } from '@/components/form'
import { useApi, type AiProvider, type AiSettings as Status } from '@/lib/api'
import { useAction } from '@/lib/use-action'
import { monthDay } from '@/lib/utils'

const PROVIDERS: Record<AiProvider, { name: string; company: string; keyUrl: string; keySite: string; terms: string }> = {
  claude: {
    name: 'Claude',
    company: 'Anthropic',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keySite: 'the Claude Console',
    terms:
      "This is paid use, billed to your Claude Console account and separate from a Claude subscription. Set a monthly spend limit there. Anthropic's commercial terms say it doesn't train on what's sent this way.",
  },
  gemini: {
    name: 'Gemini',
    company: 'Google',
    keyUrl: 'https://aistudio.google.com/apikey',
    keySite: 'Google AI Studio',
    terms:
      "On a free key, Google uses what's sent to improve its products and people may review it, so don't send anything with your name or other personal details on it. On a paid key it doesn't.",
  },
}

/** Which AI the student's work goes to, and adding or removing their own key. The key is never shown again. */
export function AiSettings() {
  const api = useApi()
  const [status, setStatus] = useState<Status | null>(null)
  const [adding, setAdding] = useState(false)
  const [provider, setProvider] = useState<AiProvider>('claude')
  const [apiKey, setApiKey] = useState('')
  const { busy, error, setError, run } = useAction()

  const load = useCallback(() => run(async () => setStatus(await api<Status>('/me/ai'))), [api, run])
  useEffect(() => {
    void load()
  }, [load])

  function close() {
    setAdding(false)
    setApiKey('')
    setError(null)
  }

  async function save() {
    const saved = await run(async () =>
      setStatus(await api<Status>('/me/ai', { method: 'PUT', body: JSON.stringify({ provider, apiKey }) })),
    )
    if (saved) close()
  }

  const own = status?.own
  const inUse = own?.provider ?? status?.server
  const chosen = PROVIDERS[provider]

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-col gap-1">
        <h3 className="font-heading text-base font-semibold">Your AI</h3>
        {status && (
          <p className="text-sm text-muted-foreground">
            {own
              ? `You're using your own ${PROVIDERS[own.provider].name} key, added ${monthDay(new Date(own.addedAt))}.`
              : status.server
                ? `You're using Fortsite's AI, which is ${PROVIDERS[status.server].name}.`
                : "Fortsite has no AI of its own set up, so exams can't be split and work isn't checked unless you add a key."}
          </p>
        )}
        {inUse && (
          <p className="text-sm text-muted-foreground">
            When you split a file, send work or ask for a hint, {PROVIDERS[inUse].company} receives that file or work,
            including any photos.
          </p>
        )}
      </div>

      {status && !adding && (status.canAdd || own) && (
        <div className="flex flex-wrap gap-2">
          {status.canAdd && (
            <Button variant="outline" onClick={() => setAdding(true)} disabled={busy}>
              {own ? 'Change key' : 'Use my own key'}
            </Button>
          )}
          {own && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => run(async () => setStatus(await api<Status>('/me/ai', { method: 'DELETE' })))}
            >
              Remove key
            </Button>
          )}
        </div>
      )}
      {own && !adding && (
        <p className="text-xs text-muted-foreground">
          {status.server
            ? `If you remove it, Fortsite's AI (${PROVIDERS[status.server].name}) is used instead.`
            : 'If you remove it, the AI parts turn off.'}{' '}
          To cancel the key itself, delete it at {PROVIDERS[own.provider].keySite} too.
        </p>
      )}

      {adding && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <fieldset className="flex gap-4 text-sm">
            <legend className="mb-1">Which AI is the key for?</legend>
            {(Object.keys(PROVIDERS) as AiProvider[]).map((p) => (
              <label key={p} className="flex items-center gap-1.5">
                <input type="radio" name="ai-provider" checked={provider === p} onChange={() => setProvider(p)} />
                {PROVIDERS[p].name}
              </label>
            ))}
          </fieldset>
          <p id="ai-key-terms" className="text-sm text-muted-foreground">
            Create a key at{' '}
            <a href={chosen.keyUrl} target="_blank" rel="noreferrer" className="underline">
              {chosen.keySite}
            </a>
            . {chosen.terms}
          </p>
          <label className="flex flex-col gap-1 text-sm">
            API key
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className={`${inputClass} max-w-md`}
              aria-describedby="ai-key-terms ai-key-storage"
            />
          </label>
          <p id="ai-key-storage" className="text-xs text-muted-foreground">
            The key is stored encrypted, is only used for your own work, and is never shown again. Delete my data
            removes it too.
          </p>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !apiKey.trim()}>
              {busy ? 'Checking…' : 'Check and save'}
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </section>
  )
}
