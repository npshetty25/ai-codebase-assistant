import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { highlightCode } from '../lib/highlight';

// Matches citations like `src/app.ts:12-40` or `src/app.ts:12`
const CITATION = /^([\w./@-]+\.[\w]+):(\d+)(?:-(\d+))?$/;

interface Props {
  children: string;
  /** Called when the user clicks a `path:line` citation in the text. */
  onCitation?: (path: string, startLine: number, endLine?: number) => void;
}

/**
 * Renders AI answers: GitHub-flavored Markdown with highlighted code blocks.
 * Inline `path:start-end` citations become clickable when onCitation is given.
 * Raw HTML in the Markdown is not rendered (react-markdown's default).
 */
export default function Markdown({ children, onCitation }: Props) {
  return (
    <div className="markdown text-sm leading-relaxed text-gray-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children: code }) {
            const text = String(code ?? '');
            const lang = /language-(\w+)/.exec(className ?? '')?.[1];

            // Fenced code block
            if (lang || text.includes('\n')) {
              return (
                <code
                  className="hljs block"
                  dangerouslySetInnerHTML={{ __html: highlightCode(text.replace(/\n$/, ''), lang) }}
                />
              );
            }

            // Inline code: maybe a citation
            const match = CITATION.exec(text.trim());
            if (match && onCitation) {
              const [, path, start, end] = match;
              return (
                <button
                  type="button"
                  onClick={() => onCitation(path, Number(start), end ? Number(end) : undefined)}
                  className="font-mono text-xs bg-brand-500/15 text-brand-300 hover:bg-brand-500/30 px-1.5 py-0.5 rounded transition-colors"
                  title="Open in file viewer"
                >
                  {text}
                </button>
              );
            }
            return <code className="font-mono text-xs bg-black/30 px-1.5 py-0.5 rounded">{text}</code>;
          },
          pre({ children: inner }) {
            return <pre className="bg-black/40 rounded-lg p-3 my-3 overflow-x-auto text-xs">{inner}</pre>;
          },
          a({ href, children: inner }) {
            return (
              <a href={href} target="_blank" rel="noreferrer noopener" className="text-brand-400 underline">
                {inner}
              </a>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
