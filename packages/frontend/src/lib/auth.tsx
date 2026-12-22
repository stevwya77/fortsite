import * as clerk from '@clerk/react'
import { createContext, useCallback, useContext, useState, type ReactElement, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/**
 * Sign-in for the app: Clerk normally, or the local dev sign-in for offline
 * work (`bun run dev:offline`). Dev sign-in needs VITE_DEV_AUTH=1 and only
 * exists in the Vite dev server: `import.meta.env.DEV` is false in every
 * build, so a deployed app always uses Clerk and this branch is dropped.
 *
 * Components use these wrappers, never `@clerk/react` directly.
 */
const devAuth = import.meta.env.DEV && import.meta.env.VITE_DEV_AUTH === '1'

const DEV_NAME = /^[a-z0-9-]{1,32}$/
const STORAGE_KEY = 'fortsite-dev-user'

/** Which dev student to sign in as: VITE_DEV_USER, else "student". Must match the API's dev:<name> rule. */
function defaultDevUser() {
  const name = import.meta.env.VITE_DEV_USER ?? 'student'
  return DEV_NAME.test(name) ? name : 'student'
}

type DevSession = { user: string | null; signIn: () => void; signOut: () => void }
const DevContext = createContext<DevSession | null>(null)

function DevAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<string | null>(() => localStorage.getItem(STORAGE_KEY))
  const signIn = useCallback(() => {
    const name = defaultDevUser()
    localStorage.setItem(STORAGE_KEY, name)
    setUser(name)
  }, [])
  const signOut = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY)
    setUser(null)
  }, [])
  return <DevContext.Provider value={{ user, signIn, signOut }}>{children}</DevContext.Provider>
}

function useDev() {
  const session = useContext(DevContext)
  if (!session) throw new Error('Dev sign-in used outside its provider')
  return session
}

/** Wraps the app in whichever sign-in is in use. */
export function AuthProvider({ children }: { children: ReactNode }) {
  if (devAuth) return <DevAuthProvider>{children}</DevAuthProvider>
  const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY
  if (!publishableKey) {
    return (
      <p className="p-6">
        Missing VITE_CLERK_PUBLISHABLE_KEY. Copy packages/frontend/.env.example to packages/frontend/.env.local and
        fill it in, or run <code>bun run dev:offline</code> to sign in locally without Clerk.
      </p>
    )
  }
  return <clerk.ClerkProvider publishableKey={publishableKey}>{children}</clerk.ClerkProvider>
}

/** Shows its children only when signed in (or only when signed out). */
export const Show = devAuth
  ? function DevShow({ when, children }: { when: 'signed-in' | 'signed-out'; children: ReactNode }) {
      const { user } = useDev()
      return (when === 'signed-in') === (user !== null) ? <>{children}</> : null
    }
  : clerk.Show

/** Wraps a button that opens sign-in. */
export const SignInButton = devAuth
  ? function DevSignInButton({ children }: { mode?: 'modal'; children: ReactElement }) {
      const { signIn } = useDev()
      return (
        <div className="flex flex-col gap-2" onClick={signIn}>
          {children}
          <span className="text-xs text-muted-foreground">Dev sign-in: you'll be the made-up student "{defaultDevUser()}".</span>
        </div>
      )
    }
  : clerk.SignInButton

/** The signed-in student's menu. */
export const UserButton = devAuth
  ? function DevUserButton() {
      const { user, signOut } = useDev()
      return (
        <div className="flex items-center gap-2">
          <span className="rounded border border-dashed px-2 py-1 text-xs text-muted-foreground" title="Local dev sign-in, no Clerk">
            dev: {user}
          </span>
          <Button variant="ghost" size="sm" onClick={signOut}>
            Sign out
          </Button>
        </div>
      )
    }
  : clerk.UserButton

/** The student's first name for a greeting, if their sign-in has one. Never sent to the API. */
export const useFirstName: () => string | null = devAuth
  ? () => null
  : function useClerkFirstName() {
      return clerk.useUser().user?.firstName ?? null
    }

/** Returns a function that gets the current sign-in token for the API. */
export const useGetToken: () => () => Promise<string | null> = devAuth
  ? function useDevToken() {
      const { user } = useDev()
      return useCallback(async () => (user ? `dev:${user}` : null), [user])
    }
  : function useClerkToken() {
      return clerk.useAuth().getToken
    }

/** Returns a function that signs the student out. */
export const useSignOut: () => () => Promise<void> = devAuth
  ? function useDevSignOut() {
      const { signOut } = useDev()
      return useCallback(async () => signOut(), [signOut])
    }
  : function useClerkSignOut() {
      const { signOut } = clerk.useClerk()
      return useCallback(async () => {
        await signOut()
      }, [signOut])
    }
