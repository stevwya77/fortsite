import { Button } from '@/components/ui/button'
import { Workspace } from '@/components/workspace'
import { Show, SignInButton } from '@/lib/auth'

function App() {
  return (
    <>
      <Show when="signed-out">
        <div className="mx-auto flex min-h-svh max-w-4xl flex-col gap-8 p-6">
          <p className="font-heading text-xl font-semibold">Fortsite</p>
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
        </div>
      </Show>
      <Show when="signed-in">
        <Workspace />
      </Show>
    </>
  )
}

export default App
