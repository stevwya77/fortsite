import 'katex/dist/katex.min.css'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import { closeInlineMath, normalizeMath } from '@/lib/math-text'

const plugins = { remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex] }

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
      {closeInlineMath(text.replace(/\$\$([\s\S]+?)\$\$/g, (_, math: string) => `$${math.trim()}$`))}
    </ReactMarkdown>
  )
}
