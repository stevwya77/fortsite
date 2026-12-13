import { Show, SignInButton, UserButton } from '@clerk/react'
import { Button } from '@/components/ui/button'
import { DeleteAccount } from '@/components/delete-account'
import { Documents } from '@/components/documents'

function App() {
  return (
    <div className="mx-auto flex min-h-svh max-w-2xl flex-col gap-8 p-6">
      <header className="flex items-center justify-between">
        <h1 className="font-heading text-2xl font-semibold">Fortsite</h1>
        <Show when="signed-in">
          <UserButton />
        </Show>
      </header>

      <Show when="signed-out">
        <main className="flex flex-1 flex-col justify-center gap-4">
          <p className="text-lg">A study app that breaks exam questions into the skills behind them.</p>
          <p className="text-sm text-muted-foreground">
            Everything you upload is private to you. You must be 18 or older to use Fortsite.
          </p>
          <SignInButton mode="modal">
            <Button size="lg" className="self-start">
              Sign in
            </Button>
          </SignInButton>
        </main>
      </Show>

      <Show when="signed-in">
        <main className="flex flex-col gap-8">
          <Documents />
          <DeleteAccount />
        </main>
      </Show>
    </div>
  )
}

export default App
