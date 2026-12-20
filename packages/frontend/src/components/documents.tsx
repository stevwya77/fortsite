import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { inputClass } from '@/components/form'
import { json, useApi, type Course, type DocumentKind, type Season, type StudyDocument } from '@/lib/api'

const KINDS: { value: DocumentKind; label: string }[] = [
  { value: 'exam', label: 'Past exam' },
  { value: 'practice_exam', label: 'Practice exam' },
  { value: 'syllabus', label: 'Syllabus' },
  { value: 'rubric', label: 'Rubric' },
  { value: 'other', label: 'Other' },
]
const kindLabel = (kind: DocumentKind) => KINDS.find((k) => k.value === kind)?.label ?? kind

const SEASONS: { value: Season; label: string }[] = [
  { value: 'winter', label: 'Winter' },
  { value: 'spring', label: 'Spring' },
  { value: 'summer', label: 'Summer' },
  { value: 'fall', label: 'Fall' },
]
/** "Fall 2024", "Fall", "2024" or "", from whatever parts are set. */
const termLabel = (doc: Pick<StudyDocument, 'season' | 'year'>) =>
  [SEASONS.find((s) => s.value === doc.season)?.label, doc.year].filter(Boolean).join(' ')

/** Types the AI can read. HEIC photos need converting to JPEG first. */
const SPLITTABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp'])

/** A syllabus or rubric is read into the course plan, not split into questions. */
const isPlanFile = (doc: StudyDocument) => doc.kind === 'syllabus' || doc.kind === 'rubric'

function readLabel(doc: StudyDocument) {
  if (doc.kind === 'syllabus') return doc.extractionStatus === 'idle' ? 'Read syllabus' : 'Read again'
  if (doc.kind === 'rubric') return doc.extractionStatus === 'idle' ? 'Read rubric' : 'Read again'
  return doc.extractionStatus === 'idle' ? 'Split into questions' : 'Split again'
}
const POLL_MS = 5000

export function Documents({
  course,
  courses,
  onReview,
  onPlan,
  onSkillsChanged,
}: {
  course: Course
  courses: Course[]
  onReview: (documentId: string) => void
  /** Opens the Plan tab, where a syllabus's weeks and a rubric's points are reviewed. */
  onPlan: () => void
  onSkillsChanged: () => void
}) {
  const api = useApi()
  const [allDocuments, setDocuments] = useState<StudyDocument[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const wasRunning = useRef(new Set<string>())

  const load = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: StudyDocument[] }>('/documents')
      setDocuments(documents)
      // When a split finishes, the AI may have added skills to the course.
      const running = new Set(documents.filter((d) => d.extractionStatus === 'running').map((d) => d.id))
      if ([...wasRunning.current].some((id) => !running.has(id))) onSkillsChanged()
      wasRunning.current = running
    } catch (err) {
      setError((err as Error).message)
    }
  }, [api, onSkillsChanged])

  useEffect(() => {
    load()
  }, [load])

  // While the AI is working on a document, check on it every few seconds.
  const anyRunning = allDocuments?.some((d) => d.extractionStatus === 'running')
  useEffect(() => {
    if (!anyRunning) return
    const timer = setInterval(load, POLL_MS)
    return () => clearInterval(timer)
  }, [anyRunning, load])

  const documents = allDocuments?.filter((d) => d.courseId === course.id) ?? null
  const unfiled = allDocuments?.filter((d) => !d.courseId || !courses.some((c) => c.id === d.courseId)) ?? []

  async function split(doc: StudyDocument) {
    setError(null)
    setDocuments((docs) => docs?.map((d) => (d.id === doc.id ? { ...d, extractionStatus: 'running' } : d)) ?? null)
    wasRunning.current.add(doc.id)
    // This request can take minutes. Polling shows progress meanwhile.
    api(`/documents/${doc.id}/extract`, { method: 'POST' })
      .catch((err) => setError((err as Error).message))
      .finally(load)
  }

  async function moveHere(doc: StudyDocument) {
    setError(null)
    try {
      await api(`/documents/${doc.id}`, json('PATCH', { courseId: course.id }))
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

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
      <UploadForm courseId={course.id} onUploaded={load} />

      <section className="flex flex-col gap-3">
        <h2 className="font-heading text-lg font-semibold">Files for {course.name}</h2>
        <p className="text-sm text-muted-foreground">
          Only you can see these. Use <strong>Split into questions</strong> to have the AI pull out each question, its
          solution steps and the skills it uses. It takes a minute or two per exam. Then review what it found. A
          syllabus (optional) lets the app follow the class week by week, and a rubric tells cram mode what the exam is
          worth; the AI reads them into your Plan.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {documents === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No files in this course yet. Upload a past exam to start.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {documents.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{doc.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {kindLabel(doc.kind)} · {(doc.sizeBytes / 1024).toFixed(0)} KB
                  </p>
                  <TermEditor doc={doc} onSaved={load} onError={setError} />
                  <SplitStatus doc={doc} />
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-2">
                  {doc.extractionStatus !== 'idle' &&
                    (isPlanFile(doc) ? (
                      doc.extractionStatus === 'done' && (
                        <Button size="sm" onClick={onPlan}>
                          Review in Plan
                        </Button>
                      )
                    ) : (
                      <Button size="sm" onClick={() => onReview(doc.id)}>
                        Review questions
                      </Button>
                    ))}
                  {SPLITTABLE.has(doc.contentType) && doc.extractionStatus !== 'running' && (
                    <Button
                      variant={doc.extractionStatus === 'done' ? 'outline' : 'default'}
                      size="sm"
                      onClick={() => split(doc)}
                    >
                      {readLabel(doc)}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => open(doc.id)}>
                    Open
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={doc.extractionStatus === 'running'}
                    title={doc.extractionStatus === 'running' ? 'Wait until the AI finishes' : undefined}
                    onClick={() => remove(doc)}
                  >
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {unfiled.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="font-heading text-lg font-semibold">Files not in a course</h2>
          <ul className="divide-y rounded-lg border">
            {unfiled.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 p-3">
                <p className="min-w-0 truncate font-medium">{doc.title}</p>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" size="sm" onClick={() => moveHere(doc)}>
                    Move to {course.name}
                  </Button>
                  <Button variant="destructive" size="sm" onClick={() => remove(doc)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function SeasonSelect(props: { name?: string; defaultValue: string; ariaLabel?: string }) {
  return (
    <select name={props.name} defaultValue={props.defaultValue} aria-label={props.ariaLabel} className={inputClass}>
      <option value="">No term</option>
      {SEASONS.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  )
}

/** Shows when an upload is from ("Fall 2024") and lets the student set or fix it in place. */
function TermEditor({
  doc,
  onSaved,
  onError,
}: {
  doc: StudyDocument
  onSaved: () => Promise<void>
  onError: (message: string | null) => void
}) {
  const api = useApi()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = termLabel(doc)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const yearText = String(data.get('year') ?? '').trim()
    setBusy(true)
    onError(null)
    try {
      await api(
        `/documents/${doc.id}`,
        json('PATCH', {
          season: String(data.get('season') ?? '') || null,
          year: yearText ? Number(yearText) : null,
        }),
      )
      await onSaved()
      setEditing(false)
    } catch (err) {
      onError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <p className="text-xs text-muted-foreground">
        {label || 'No term'}{' '}
        <button type="button" onClick={() => setEditing(true)} className="underline hover:text-foreground">
          {label ? 'Edit' : 'Add term'}
        </button>
      </p>
    )
  }

  return (
    <form onSubmit={save} className="mt-1 flex flex-wrap items-center gap-2">
      <div className="w-28">
        <SeasonSelect name="season" defaultValue={doc.season ?? ''} ariaLabel="Term" />
      </div>
      <input
        name="year"
        inputMode="numeric"
        pattern="\d{4}"
        placeholder="2025"
        defaultValue={doc.year ?? ''}
        aria-label="Year"
        className={`${inputClass} w-20`}
      />
      <Button type="submit" size="sm" disabled={busy}>
        Save
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
        Cancel
      </Button>
    </form>
  )
}

function SplitStatus({ doc }: { doc: StudyDocument }) {
  if (isPlanFile(doc)) {
    if (doc.extractionStatus === 'running') return <p className="mt-1 text-xs font-medium">Reading… this takes about a minute.</p>
    if (doc.extractionStatus === 'failed') return <p className="mt-1 text-xs text-destructive">Couldn't read it: {doc.extractionError}</p>
    if (doc.extractionStatus === 'done' && doc.extractionError) {
      return <p className="mt-1 text-xs text-destructive">The last read didn't finish, so the earlier plan is kept: {doc.extractionError}</p>
    }
    if (doc.extractionStatus === 'idle' && !SPLITTABLE.has(doc.contentType)) {
      return <p className="mt-1 text-xs text-muted-foreground">HEIC photos can't be read yet. Upload a JPEG instead.</p>
    }
    return null
  }
  if (doc.extractionStatus === 'running') {
    return (
      <p className="mt-1 text-xs font-medium">
        Splitting into questions… this can take a few minutes. Questions appear in Review as each batch finishes.
      </p>
    )
  }
  if (doc.extractionStatus === 'done' && doc.extractionError) {
    return <p className="mt-1 text-xs text-destructive">The last split didn't finish, so the earlier questions are kept: {doc.extractionError}</p>
  }
  if (doc.extractionStatus === 'failed') {
    return <p className="mt-1 text-xs text-destructive">Couldn't split: {doc.extractionError}</p>
  }
  if (doc.extractionStatus === 'idle' && !SPLITTABLE.has(doc.contentType)) {
    return <p className="mt-1 text-xs text-muted-foreground">HEIC photos can't be split yet. Upload a JPEG instead.</p>
  }
  return null
}

function UploadForm({ courseId, onUploaded }: { courseId: string; onUploaded: () => void }) {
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
      <input type="hidden" name="courseId" value={courseId} />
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
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem_7rem_6rem]">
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
          Term
          <SeasonSelect name="season" defaultValue="" />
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
