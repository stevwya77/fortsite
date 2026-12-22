import { Button } from '@/components/ui/button'
import { AiSettings } from '@/components/ai-settings'
import { DeleteAccount } from '@/components/delete-account'

/** Account settings. The only place "Delete my data" appears. */
export function Settings({ onBack }: { onBack: () => void }) {
  return (
    <main className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-xl font-semibold">Settings</h2>
        <Button variant="ghost" onClick={onBack}>
          Back to studying
        </Button>
      </div>

      <section className="flex flex-col gap-1 rounded-lg border p-4">
        <h3 className="font-heading text-base font-semibold">Sign-in and email</h3>
        <p className="text-sm text-muted-foreground">
          To change your email or sign out, click your picture in the top right corner.
        </p>
      </section>

      <AiSettings />

      <section className="flex flex-col gap-1 rounded-lg border p-4">
        <h3 className="font-heading text-base font-semibold">Your privacy</h3>
        <p className="text-sm text-muted-foreground">
          Everything you upload is private to you: no other student can see your files, questions, skills or practice.
          The AI above gets only what you send it.
        </p>
      </section>

      <DeleteAccount />
    </main>
  )
}
