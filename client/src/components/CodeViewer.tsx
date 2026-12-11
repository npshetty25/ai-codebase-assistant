import { useEffect, useMemo, useRef } from 'react';
import { highlightCode } from '../lib/highlight';

// Each code line is exactly this tall, so line numbers, the highlight band
// and scrolling can all be computed from line numbers.
const LINE_PX = 20;
const PAD_PX = 12;

interface Props {
  code: string;
  language: string;
  /** Lines to highlight and scroll to (1-based, inclusive). */
  highlight?: { start: number; end: number };
}

export default function CodeViewer({ code, language, highlight }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const html = useMemo(() => highlightCode(code, language), [code, language]);
  const lineCount = useMemo(() => code.split('\n').length, [code]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = highlight ? Math.max((highlight.start - 4) * LINE_PX, 0) : 0;
  }, [highlight, code]);

  return (
    <div ref={scrollRef} className="relative overflow-auto h-full bg-surface-900/60 rounded-lg">
      <div className="relative flex min-w-max font-mono text-[13px]" style={{ lineHeight: `${LINE_PX}px` }}>
        {highlight && (
          <div
            className="absolute left-0 right-0 bg-brand-500/15 border-l-2 border-brand-400 pointer-events-none"
            style={{
              top: PAD_PX + (highlight.start - 1) * LINE_PX,
              height: (highlight.end - highlight.start + 1) * LINE_PX,
            }}
          />
        )}
        <div
          className="select-none text-right text-gray-600 pr-4 pl-3 border-r border-gray-800 sticky left-0 bg-surface-900"
          style={{ paddingTop: PAD_PX, paddingBottom: PAD_PX }}
          aria-hidden
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <pre className="relative pl-4 pr-6 m-0" style={{ paddingTop: PAD_PX, paddingBottom: PAD_PX }}>
          <code className="hljs !bg-transparent !p-0" dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      </div>
    </div>
  );
}
