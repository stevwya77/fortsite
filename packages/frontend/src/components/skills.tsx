import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { inputClass, textareaClass } from '@/components/form'
import { json, useApi, type Course, type Skill } from '@/lib/api'

const LAYERS = [1, 2, 3, 4, 5, 6]

/** The course's skill graph, by layer (1 is the foundation). */
export function Skills({ course, skills, onChanged }: { course: Course; skills: Skill[]; onChanged: () => void }) {
  const api = useApi()
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const nameOf = (id: string) => skills.find((s) => s.id === id)?.name ?? 'Unknown'

  async function save(id: string | null, data: Partial<Skill>) {
    setError(null)
    try {
      if (id) await api(`/skills/${id}`, json('PATCH', data))
      else await api(`/courses/${course.id}/skills`, json('POST', data))
      setEditing(null)
      onChanged()
      return true
    } catch (err) {
      setError((err as Error).message)
      return false
    }
  }

  async function remove(skill: Skill) {
    if (!window.confirm(`Delete "${skill.name}"? It will be removed from every step tagged with it.`)) return
    setError(null)
    try {
      await api(`/skills/${skill.id}`, { method: 'DELETE' })
      onChanged()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div>
        <h2 className="font-heading text-lg font-semibold">Skills in {course.name}</h2>
        <p className="text-sm text-muted-foreground">
          Small skills that questions are built from. Layer 1 is the foundation; each layer builds on the ones below.
          Units group skills on the Study map. Skills marked "AI" were added while splitting exams.
        </p>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}

      <SkillForm skills={skills} onSubmit={(data) => save(null, data)} submitLabel="Add skill" />

      {LAYERS.slice()
        .reverse()
        .map((layer) => {
          const inLayer = skills.filter((s) => s.layer === layer)
          if (!inLayer.length) return null
          return (
            <div key={layer} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Layer {layer}</h3>
              <ul className="divide-y rounded-lg border">
                {inLayer.map((s) =>
                  editing === s.id ? (
                    <li key={s.id} className="p-3">
                      <SkillForm
                        skills={skills}
                        initial={s}
                        submitLabel="Save"
                        onSubmit={(data) => save(s.id, data)}
                        onCancel={() => setEditing(null)}
                      />
                    </li>
                  ) : (
                    <li key={s.id} className="flex items-start justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {s.name}
                          {s.source === 'ai' && (
                            <span className="ml-2 rounded-full border px-1.5 text-xs font-normal">AI</span>
                          )}
                        </p>
                        {s.unit && <p className="text-xs text-muted-foreground">{s.unit}</p>}
                        {s.description && <p className="text-sm text-muted-foreground">{s.description}</p>}
                        {s.requires.length > 0 && (
                          <p className="text-xs text-muted-foreground">Builds on: {s.requires.map(nameOf).join(', ')}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button variant="outline" size="sm" onClick={() => setEditing(s.id)}>
                          Edit
                        </Button>
                        <Button variant="destructive" size="sm" onClick={() => remove(s)}>
                          Delete
                        </Button>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            </div>
          )
        })}
    </section>
  )
}

function SkillForm({
  skills,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  skills: Skill[]
  initial?: Skill
  submitLabel: string
  onSubmit: (data: { name: string; description: string; layer: number; unit: string; requires: string[] }) => Promise<boolean>
  onCancel?: () => void
}) {
  const [requires, setRequires] = useState<string[]>(initial?.requires ?? [])
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    const ok = await onSubmit({
      name: String(data.get('name') ?? ''),
      description: String(data.get('description') ?? ''),
      layer: Number(data.get('layer') ?? 1),
      unit: String(data.get('unit') ?? ''),
      requires,
    })
    setBusy(false)
    if (ok && !initial) {
      form.reset()
      setRequires([])
    }
  }

  const options = skills.filter((s) => s.id !== initial?.id && !requires.includes(s.id))

  return (
    <form onSubmit={submit} className={`flex flex-col gap-2 ${initial ? '' : 'rounded-lg border p-4'}`}>
      <div className="grid gap-2 sm:grid-cols-[1fr_6rem]">
        <input name="name" required maxLength={120} placeholder="Skill name" defaultValue={initial?.name} className={inputClass} />
        <select name="layer" defaultValue={initial?.layer ?? 1} className={inputClass} aria-label="Layer">
          {LAYERS.map((l) => (
            <option key={l} value={l}>
              Layer {l}
            </option>
          ))}
        </select>
      </div>
      <input
        name="unit"
        maxLength={80}
        list="skill-units"
        placeholder="Unit, such as Logic (groups skills on the Study map)"
        defaultValue={initial?.unit}
        className={inputClass}
      />
      <datalist id="skill-units">
        {[...new Set(skills.map((s) => s.unit).filter(Boolean))].sort().map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
      <textarea
        name="description"
        rows={2}
        maxLength={1000}
        placeholder="What this skill means, in a sentence"
        defaultValue={initial?.description}
        className={textareaClass}
      />
      <div className="flex flex-wrap items-center gap-1 text-sm">
        <span className="text-muted-foreground">Builds on:</span>
        {requires.map((id) => (
          <button
            type="button"
            key={id}
            className="rounded-full border px-2 py-0.5 text-xs hover:bg-muted"
            onClick={() => setRequires(requires.filter((r) => r !== id))}
          >
            {skills.find((s) => s.id === id)?.name ?? 'Unknown'} ×
          </button>
        ))}
        <select
          className="h-6 rounded-md border border-input bg-background px-1 text-xs"
          value=""
          onChange={(e) => e.target.value && setRequires([...requires, e.target.value])}
        >
          <option value="">+ Add</option>
          {options.map((s) => (
            <option key={s.id} value={s.id}>
              {s.layer}. {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
