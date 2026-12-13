import { useClerk } from '@clerk/react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useApi } from '@/lib/api'

/** Deletes every file and record the app holds for this student, then the account. */
export function DeleteAccount() {
  const api = useApi()
  const { signOut } = useClerk()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function deleteEverything() {
    const answer = window.prompt(
      'This deletes all your uploaded files, your study data and your account. It cannot be undone.\n\nType DELETE to confirm.',
    )
    if (answer !== 'DELETE') return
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

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-destructive/30 p-4">
      <h2 className="font-heading text-lg font-semibold">Delete my data</h2>
      <p className="text-sm text-muted-foreground">
        Removes all your files, study data and your account.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button variant="destructive" onClick={deleteEverything} disabled={busy} className="self-start">
        {busy ? 'Deleting…' : 'Delete everything'}
      </Button>
    </section>
  )
}
