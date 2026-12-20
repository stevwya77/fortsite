/**
 * A question's units as small tags. Shown only once the question's unit step is
 * answered, since the units are that step's answer.
 */
export function UnitTags({ units }: { units: string[] }) {
  if (!units.length) return null
  return (
    <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Units">
      {units.map((u) => (
        <li key={u} className="rounded-md border bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground">
          {u}
        </li>
      ))}
    </ul>
  )
}
