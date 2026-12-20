/**
 * Fixes the math delimiters the AI gets wrong, so remark-math can read them.
 * Stored text is left as it is; this runs each time the text is shown.
 */

/**
 * Puts every $$...$$ on lines of its own. Markdown only treats $$ as display
 * math when the opening and closing $$ each sit alone on a line. The AI often
 * writes "...$$ Recall that..." on one line, which otherwise swallows the
 * rest of the text into one broken formula.
 */
export function displayMathOnOwnLines(text: string) {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math: string) => `\n\n$$\n${math.trim()}\n$$\n\n`)
}

/** A single $ that isn't escaped (\$) and isn't half of $$. */
const SINGLE_DOLLAR = /(?<![\\$])\$(?!\$)/g

/**
 * Closes inline math the AI opened and never closed, such as
 * "is $\{\epsilon, b\}." Without this the $ shows as text and the LaTeX
 * comes through raw. When a line has an odd number of single $, the last one
 * is taken as the unclosed one and a $ is added at the end of its line,
 * before any closing punctuation. Display math blocks are left alone.
 */
export function closeInlineMath(text: string) {
  let inDisplay = false
  return text
    .split('\n')
    .map((line) => {
      if (line.trim() === '$$') {
        inDisplay = !inDisplay
        return line
      }
      if (inDisplay) return line
      const dollars = [...line.matchAll(SINGLE_DOLLAR)]
      if (dollars.length % 2 === 0) return line
      const open = dollars.at(-1)!.index
      const [, math, tail] = /^([\s\S]*?)([\s.,;:!?)]*)$/.exec(line.slice(open + 1))!
      if (!math!.trim()) return line
      return `${line.slice(0, open + 1)}${math}$${tail}`
    })
    .join('\n')
}

/** Both fixes, for a block of Markdown. */
export function normalizeMath(text: string) {
  return closeInlineMath(displayMathOnOwnLines(text))
}
