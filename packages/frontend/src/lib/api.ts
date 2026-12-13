import { useAuth } from '@clerk/react'
import { useCallback } from 'react'

const baseUrl = (import.meta.env.VITE_API_URL ?? '/api').replace(/\/+$/, '')

export type DocumentKind = 'exam' | 'practice_exam' | 'syllabus' | 'rubric' | 'other'

export type StudyDocument = {
  id: string
  kind: DocumentKind
  title: string
  year: number | null
  contentType: string
  sizeBytes: number
  createdAt: string
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * Returns a fetch for the API that attaches the signed-in user's Clerk token.
 * The token goes in a header, never a cookie, so other sites can't borrow it.
 */
export function useApi() {
  const { getToken } = useAuth()

  return useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      const token = await getToken()
      if (!token) throw new ApiError('Your session has no sign-in token yet. Try signing out and back in.', 401)
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message =
          res.status === 401
            ? 'The server did not accept your sign-in. Check the API terminal for the reason.'
            : (body.error ?? `Request failed (${res.status})`)
        throw new ApiError(message, res.status)
      }
      return body as T
    },
    [getToken],
  )
}
