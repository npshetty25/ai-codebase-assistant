import { lazy, Suspense } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { highlightCode } from '../lib/highlight';

// Mermaid is large: only load it when an answer contains a diagram
const Mermaid = lazy(() => import('./Mermaid'));

// Matches citations like `src/app.ts:12-40` or `src/app.ts:12`
const CITATION = /^([\w./@-]+\.[\w]+):(\d+)(?:-(\d+))?$/;

interface Props {
  children: string;
  /** Called when the user clicks a `path:line` citation (or a known file path) in the text. */
  onCitation?: (path: string, startLine?: number, endLine?: number) => void;
  /** Paths of the project's files: inline code naming one becomes clickable too. */
  knownPaths?: ReadonlySet<string>;
  /** True while the text is still being written (diagrams are drawn once it's done). */
  streaming?: boolean;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

/** The text and language of a <pre><code class="language-x"> node, if it is one. */
function fencedBlock(pre: HastNode | undefined) {
  const code = pre?.children?.find((c) => c.type === 'element' && c.tagName === 'code');
  if (!code) return null;
  const classes = Array.isArray(code.properties?.className) ? (code.properties.className as string[]) : [];
  const lang = classes.find((c) => c.startsWith('language-'))?.slice('language-'.length);
  const text = (code.children ?? []).map((c) => c.value ?? '').join('');
  return { lang, text };
}

const citationClass =
  'font-mono text-xs bg-brand-500/15 text-brand-300 hover:bg-brand-500/30 px-1.5 py-0.5 rounded transition-colors';

/**
 * Renders AI answers: GitHub-flavored Markdown with highlighted code blocks
 * and Mermaid diagrams. Inline `path:start-end` citations (and, with
 * knownPaths, plain file paths) become clickable when onCitation is given.
 * Raw HTML in the Markdown is not rendered (react-markdown's default).
 */
export default function Markdown({ children, onCitation, knownPaths, streaming }: Props) {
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

            // Inline code: maybe a citation or a file of the project
            const trimmed = text.trim();
            const match = CITATION.exec(trimmed);
            if (match && onCitation) {
              const [, path, start, end] = match;
              return (
                <button
                  type="button"
                  onClick={() => onCitation(path, Number(start), end ? Number(end) : undefined)}
                  className={citationClass}
                  title="Show this code"
                >
                  {text}
                </button>
              );
            }
            const path = trimmed.replace(/^\.\//, '');
            if (onCitation && knownPaths?.has(path)) {
              return (
                <button type="button" onClick={() => onCitation(path)} className={citationClass} title="Show this file">
                  {text}
                </button>
              );
            }
            return <code className="font-mono text-xs bg-black/30 px-1.5 py-0.5 rounded">{text}</code>;
          },
          pre({ node, children: inner }) {
            const block = fencedBlock(node as HastNode | undefined);
            if (block?.lang === 'mermaid') {
              if (streaming) {
                return (
                  <div className="my-3 rounded-lg border border-dashed border-gray-700 p-4 text-xs text-gray-500">
                    The diagram will be drawn when the answer is finished…
                  </div>
                );
              }
              const code = block.text.replace(/\n$/, '');
              return (
                <Suspense fallback={<div className="my-3 h-40 rounded-lg bg-black/20 animate-pulse" />}>
                  <Mermaid code={code} />
                </Suspense>
              );
            }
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
