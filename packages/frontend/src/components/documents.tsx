import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { useApi, type DocumentKind, type StudyDocument } from '@/lib/api'

const KINDS: { value: DocumentKind; label: string }[] = [
  { value: 'exam', label: 'Past exam' },
  { value: 'practice_exam', label: 'Practice exam' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'rubric', label: 'Rubric' },
  { value: 'other', label: 'Other' },
]
const kindLabel = (kind: DocumentKind) => KINDS.find((k) => k.value === kind)?.label ?? kind

const inputClass =
  'h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

export function Documents() {
  const api = useApi()
  const [documents, setDocuments] = useState<StudyDocument[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: StudyDocument[] }>('/documents')
      setDocuments(documents)
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api])

  useEffect(() => {
    load()
  }, [load])

  async function open(id: string) {
    setError(null)
    // Ask for a fresh link each time; links expire after five minutes.
    const tab = window.open('', '_blank')
    try {
      const { document } = await api<{ document: { fileUrl: string } }>(`/documents/${id}`)
      if (tab) tab.location.href = document.fileUrl
    } catch (err) {
      tab?.close()
      setError((err as Error).message)
    }
  }

  async function remove(doc: StudyDocument) {
    if (!window.confirm(`Delete "${doc.title}"? This can't be undone.`)) return
    setError(null)
    try {
      await api(`/documents/${doc.id}`, { method: 'DELETE' })
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <UploadForm onUploaded={load} />

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">Your files</h2>
        <p className="text-sm text-muted-foreground">Only you can see these.</p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {documents === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No files yet. Upload a past exam to start.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {documents.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{doc.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {kindLabel(doc.kind)}
                    {doc.year ? ` · ${doc.year}` : ''} · {(doc.sizeBytes / 1024).toFixed(0)} KB
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" size="sm" onClick={() => open(doc.id)}>
                    Open
                  </Button>
                  <Button variant="destructive" size="sm" onClick={() => remove(doc)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function UploadForm({ onUploaded }: { onUploaded: () => void }) {
  const api = useApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setError(null)
    try {
      await api('/documents', { method: 'POST', body: new FormData(form) })
      form.reset()
      onUploaded()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="font-heading text-lg font-semibold">Upload an exam or course file</h2>
      <label className="flex flex-col gap-1 text-sm">
        File (PDF or photo, up to 4 MB)
        <input
          name="file"
          type="file"
          required
          accept="application/pdf,image/png,image/jpeg,image/webp,image/heic"
          className="cursor-pointer rounded-lg border border-dashed border-input p-2 text-sm text-muted-foreground file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-secondary file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:bg-muted/50 hover:file:bg-muted"
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem_6rem]">
        <label className="flex flex-col gap-1 text-sm">
          Title
          <input name="title" placeholder="CS103 Midterm" maxLength={200} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Type
          <select name="kind" defaultValue="exam" className={inputClass}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Year
          <input name="year" inputMode="numeric" pattern="\d{4}" placeholder="2025" className={inputClass} />
        </label>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy} className="self-start">
        {busy ? 'Uploading…' : 'Upload'}
      </Button>
    </form>
  )
}
