import 'katex/dist/katex.min.css'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'

/** Shows Markdown with LaTeX math ($x^2$ inline, $$...$$ on its own line). */
export function RichText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`rich-text text-sm leading-relaxed ${className ?? ''}`}>
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
