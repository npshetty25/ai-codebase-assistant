import { useEffect, useId, useState } from 'react';

type MermaidApi = Awaited<typeof import('mermaid')>['default'];
let loading: Promise<MermaidApi> | null = null;

/** Load Mermaid on first use (it's large) and configure it once. */
function loadMermaid() {
  loading ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      // Diagrams come from AI output: no scripts, no HTML labels, no click handlers
      securityLevel: 'stricter',
      theme: 'dark',
      darkMode: true,
      fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    });
    return mermaid;
  });
  return loading;
}

/**
 * A Mermaid diagram from a ```mermaid block. Falls back to the source text
 * if it can't be drawn. Click the diagram to see it full size.
 */
export default function Mermaid({ code }: { code: string }) {
  const id = `mmd-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const [result, setResult] = useState<{ code: string; svg?: string; error?: string } | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then((mermaid) => mermaid.render(id, code))
      .then(({ svg }) => !cancelled && setResult({ code, svg }))
      .catch((err: unknown) => {
        if (!cancelled) setResult({ code, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [id, code]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [expanded]);

  const current = result?.code === code ? result : null;

  if (!current) {
    return <div className="my-3 h-40 rounded-lg bg-black/20 animate-pulse" aria-label="Drawing diagram…" />;
  }
  if (current.error || !current.svg) {
    return (
      <div className="my-3">
        <p className="text-xs text-amber-400/80 mb-1">Couldn't draw this diagram, here is its source:</p>
        <pre className="bg-black/40 rounded-lg p-3 overflow-x-auto text-xs font-mono">{code}</pre>
      </div>
    );
  }

  // The SVG is Mermaid's own output, rendered with securityLevel "stricter"
  const svg = <div className="mermaid-svg [&_svg]:max-w-full [&_svg]:h-auto [&_svg]:mx-auto" dangerouslySetInnerHTML={{ __html: current.svg }} />;
  return (
    <>
      <figure className="my-4 group relative rounded-lg border border-gray-800 bg-surface-900/60 p-4">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="block w-full cursor-zoom-in"
          aria-label="Show the diagram full size"
        >
          {svg}
        </button>
        <figcaption className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1">
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(code)}
            className="text-[11px] text-gray-400 hover:text-white bg-surface-800 border border-gray-700 rounded px-2 py-0.5"
          >
            Copy source
          </button>
        </figcaption>
      </figure>
      {expanded && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 cursor-zoom-out"
          onClick={() => setExpanded(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Diagram"
        >
          <div className="max-w-[95vw] max-h-[90vh] overflow-auto bg-surface-900 rounded-xl border border-gray-700 p-6 [&_svg]:min-w-[60vw] [&_svg]:h-auto">
            {svg}
          </div>
        </div>
      )}
    </>
  );
}
