import { Show, SignInButton, UserButton } from '@clerk/react'
import { Settings as SettingsIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Settings } from '@/components/settings'
import { Workspace } from '@/components/workspace'

function App() {
  const [page, setPage] = useState<'study' | 'settings'>('study')
  // While working a question, only the question screen shows: no header, tabs or course picker.
  const [focused, setFocused] = useState(false)
  const focus = focused && page === 'study'

  return (
    <div className={`mx-auto flex min-h-svh flex-col gap-8 p-6 ${focus ? 'max-w-5xl' : 'max-w-3xl'}`}>
      <header className={`flex items-center justify-between ${focus ? 'hidden' : ''}`}>
        <h1 className="font-heading text-2xl font-semibold">Fortsite</h1>
        <Show when="signed-in">
          <div className="flex items-center gap-2">
            <Button
              variant={page === 'settings' ? 'secondary' : 'ghost'}
              onClick={() => setPage(page === 'settings' ? 'study' : 'settings')}
              aria-pressed={page === 'settings'}
            >
              <SettingsIcon />
              Settings
            </Button>
            <UserButton />
          </div>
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
        {/* Kept mounted while on Settings so the open course, tab and practice survive the trip. */}
        <div className={page === 'settings' ? 'hidden' : 'contents'}>
          <Workspace onFocusChange={setFocused} />
        </div>
        {page === 'settings' && <Settings onBack={() => setPage('study')} />}
      </Show>
    </div>
  )
}

export default App
