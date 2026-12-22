import type { Stage } from '@/lib/api'

export const STAGES: { id: Exclude<Stage, 'done'>; label: string; blurb: string }[] = [
  { id: 'unit', label: 'Unit', blurb: 'Before you start: which units does this question use? Check every one, including earlier units it builds on.' },
  { id: 'unpack', label: 'Unpack', blurb: 'In your own words: what is the question asking for, and what does it give you?' },
  { id: 'outline', label: 'Outline', blurb: 'Build the plan before doing any math.' },
  { id: 'setup', label: 'Set up', blurb: 'Plug the givens into the plan: values into formulas, or for a proof, the assumptions and definitions written out.' },
  { id: 'solve', label: 'Solve', blurb: 'Work each step. Check them one at a time, typed or as a photo of your handwriting.' },
  { id: 'check', label: 'Check', blurb: 'Compare your answer with the goal in your notes. Does it answer exactly what was asked?' },
]

export const CONFIDENCE = ['Guessing', 'Unsure', 'Fairly sure', 'Certain']
