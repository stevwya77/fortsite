import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { inputClass } from '@/components/form'
import { useApi } from '@/lib/api'
import { useSignOut } from '@/lib/auth'

const CONFIRM_WORD = 'DELETE'

/**
 * Deletes every file and record the app holds for this student, then the account.
 * Lives on the Settings page only. Two deliberate steps: open the panel, then type
 * DELETE before the final button turns on.
 */
export function DeleteAccount() {
  const api = useApi()
  const signOut = useSignOut()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function deleteEverything() {
    if (typed !== CONFIRM_WORD) return
    setBusy(true)
    setError(null)
    try {
      await api('/me', { method: 'DELETE' })
      await signOut()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  function cancel() {
    setOpen(false)
    setTyped('')
    setError(null)
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-destructive/30 p-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading text-lg font-semibold">Delete my data</h2>
        <p className="text-sm text-muted-foreground">
          Permanently removes your account and everything in it: uploaded files, courses, questions, skills,
          practice history, photos of your work and your AI key. This cannot be undone.
        </p>
      </div>

      {!open ? (
        <Button variant="outline" onClick={() => setOpen(true)} className="self-start text-destructive">
          Delete my data…
        </Button>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            deleteEverything()
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            Type {CONFIRM_WORD} to confirm
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoFocus
              className={`${inputClass} max-w-48`}
              aria-describedby="delete-warning"
            />
          </label>
          <p id="delete-warning" className="text-sm text-destructive">
            You'll be signed out and your account will be gone.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={busy || typed !== CONFIRM_WORD}>
              {busy ? 'Deleting…' : 'Delete everything'}
            </Button>
            <Button type="button" variant="ghost" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}
