import 'katex/dist/katex.min.css'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'

const plugins = { remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex] }

/**
 * Puts every $$...$$ on lines of its own. Markdown only treats $$ as display
 * math when the opening and closing $$ each sit alone on a line. The AI often
 * writes "...$$ Recall that..." on one line, which otherwise swallows the
 * rest of the text into one broken formula.
 */
function normalizeMath(text: string) {
  return text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math: string) => `\n\n$$\n${math.trim()}\n$$\n\n`)
}

/** Shows Markdown with LaTeX math ($x^2$ inline, $$...$$ on its own line). */
export function RichText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`rich-text text-sm leading-relaxed ${className ?? ''}`}>
      <ReactMarkdown {...plugins}>{normalizeMath(text)}</ReactMarkdown>
    </div>
  )
}

/** One line of Markdown with inline math, such as a step's outline line. */
export function InlineText({ text }: { text: string }) {
  return (
    <ReactMarkdown {...plugins} components={{ p: ({ children }) => <>{children}</> }}>
      {text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math: string) => `$${math.trim()}$`)}
    </ReactMarkdown>
  )
}
