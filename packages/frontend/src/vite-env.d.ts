/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string
  /** The API's base URL. Defaults to /api, which the Vite dev server proxies. */
  readonly VITE_API_URL?: string
  /** "1" turns on the local dev sign-in (no Clerk). Ignored outside the Vite dev server. */
  readonly VITE_DEV_AUTH?: string
  /** Which dev student to sign in as, such as "sam". Defaults to "student". */
  readonly VITE_DEV_USER?: string
}
