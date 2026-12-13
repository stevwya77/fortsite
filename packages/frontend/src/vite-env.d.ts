/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string
  /** The API's base URL. Defaults to /api, which the Vite dev server proxies. */
  readonly VITE_API_URL?: string
}
