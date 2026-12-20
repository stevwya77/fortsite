import { useCallback, useState } from 'react'

/**
 * The busy flag and error message behind a button that calls the API.
 * `run` clears the last error, marks the action busy, and shows the error's
 * message if it fails. It returns whether the action succeeded.
 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (err) {
      setError((err as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, error, setError, run }
}
